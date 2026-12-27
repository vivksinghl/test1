// Physical world, settings and the link to the backend.
//
// Everything that changes state runs on the emulation thread in virtual time:
// commands from the socket are queued and applied at the next 1 kHz tick.
//
// Axes are right-handed. World: X east, Y north, Z up. Body: X right, Y forward,
// Z up. Pitch is rotation about body X (nose up positive), roll about body Y
// (right side down positive), yaw about Z (counter-clockwise from above).
// Orientation R = Rz(yaw) * Rx(pitch) * Ry(roll). SI units and radians inside.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

using Antmicro.Renode.Core;
using Antmicro.Renode.Core.Extensions;
using Antmicro.Renode.Logging;
using Antmicro.Renode.Peripherals;
using Antmicro.Renode.Peripherals.Bus;
using Antmicro.Renode.Peripherals.CPU;
using Antmicro.Renode.Peripherals.Timers;
using Antmicro.Renode.Time;

namespace Antmicro.Renode.Peripherals.FlightLab
{
    // A device on the bench. Reset() is the MCU reset line, which external modules do not have.
    public abstract class BenchDevice : IPeripheral
    {
        protected BenchDevice(World world, string key)
        {
            World = world;
            Key = key;
            world.Devices.Add(this);
        }

        public void Reset() { }

        // This module's supply came on.
        public abstract void PowerOn();

        // The whole bench starts over at t = 0.
        public virtual void Restart() { PowerOn(); }

        public virtual void Tick(double dt) { }

        public string Key { get; }

        // Powered and wired. The firmware sees exactly the same thing either way: silence.
        public bool Alive => World.On(Key + ".power") && World.On(Key + ".connected");

        protected readonly World World;
    }

    public class OneShot
    {
        public OneShot(IMachine machine, IPeripheral owner, string name, Action action)
        {
            timer = new LimitTimer(machine.ClockSource, 100000000, owner, name, limit: 1, direction: Direction.Ascending,
                enabled: false, workMode: WorkMode.OneShot, eventEnabled: true);
            timer.LimitReached += action;
        }

        public void Start(double seconds)
        {
            timer.Enabled = false;
            timer.Limit = (ulong)Math.Max(1, Math.Round(seconds * 1e8));
            timer.Value = 0;
            timer.Enabled = true;
        }

        public void Stop() { timer.Enabled = false; }

        private readonly LimitTimer timer;
    }

    public class World : IPeripheral, IExternal
    {
        public const double TickSeconds = 0.001;

        public World(IMachine machine)
        {
            this.machine = machine;
            Settings = new Dictionary<string, double>(Defaults);
            ticker = new LimitTimer(machine.ClockSource, 1000000, this, "world", limit: 1000, direction: Direction.Ascending,
                enabled: true, workMode: WorkMode.Periodic, eventEnabled: true);
            ticker.LimitReached += Tick;
            machine.MachineReset += _ => LoadFirmware();
            // Makes this object reachable from the start-up script as "lab".
            EmulationManager.Instance.CurrentEmulation.ExternalsManager.AddExternal(this, "lab");
        }

        public static readonly Dictionary<string, double> Defaults = new Dictionary<string, double>
        {
            // Physical pose the platform is driven to (m, degrees).
            {"pose.x", 0}, {"pose.y", 0}, {"pose.z", 0}, {"pose.yaw", 0}, {"pose.pitch", 0}, {"pose.roll", 0},
            {"velocity.x", 0}, {"velocity.y", 0}, {"velocity.z", 0},
            {"motion.max_speed", 20}, {"motion.max_accel", 10}, {"motion.max_rate", 90}, {"motion.max_angular_accel", 720},
            {"env.temperature", 25}, {"env.reference_pressure", 1013.25}, {"env.gravity", 9.80665},
            {"env.pressure_override", 0}, {"env.pressure_value", 1013.25},
            {"env.latitude", 28.5721}, {"env.longitude", -80.648}, {"env.ground_elevation", 3},
            {"noise.enabled", 0}, {"noise.seed", 1},
            {"board.button", 0},
            {"i2c.fault", 0},
            {"mpu6050.power", 1}, {"mpu6050.connected", 1}, {"mpu6050.ad0", 0}, {"mpu6050.stuck", 0},
            {"mpu6050.gyro_bias_x", 0}, {"mpu6050.gyro_bias_y", 0}, {"mpu6050.gyro_bias_z", 0},
            {"bmp280.power", 1}, {"bmp280.connected", 1}, {"bmp280.sdo", 0}, {"bmp280.stuck", 0},
            {"bmp280.raw_override", 0}, {"bmp280.raw_temperature", 519888}, {"bmp280.raw_pressure", 415148},
            {"gps.power", 1}, {"gps.connected", 1}, {"gps.signal", 1}, {"gps.baud", 9600}, {"gps.reacquire_time", 2},
            {"sd.power", 1}, {"sd.connected", 1}, {"sd.write_fail", 0}, {"sd.write_busy_us", 800},
            {"servo.power", 1}, {"servo.connected", 1}, {"servo.min_us", 500}, {"servo.max_us", 2500}, {"servo.speed", 600},
        };

        public Dictionary<string, double> Settings { get; }

        public List<BenchDevice> Devices { get; } = new List<BenchDevice>();

        public double Get(string key) => Settings[key];

        public bool On(string key) => Settings[key] != 0;

        public void Reset() { }

        // ---------------------------------------------------------------- time

        // Virtual seconds since the last power-on, including the instructions of the current block.
        public double Now
        {
            get
            {
                ICPU cpu;
                if(machine.SystemBus.TryGetCurrentCPU(out cpu))
                {
                    cpu.SyncTime();
                }
                return machine.ElapsedVirtualTime.TimeElapsed.TotalSeconds - timeBase;
            }
        }

        // ------------------------------------------------------------- physics

        public double[] Position = new double[3];
        public double[] Velocity = new double[3];
        public double[] Acceleration = new double[3];
        public double[] Q = { 1, 0, 0, 0 };          // body to world
        public double[] Rate = new double[3];        // body axes, rad/s, from successive poses

        public double Pressure => On("env.pressure_override")
            ? Get("env.pressure_value") * 100
            // International Standard Atmosphere, scaled to the chosen reference pressure.
            : Get("env.reference_pressure") * 100 * Math.Pow(Math.Max(0, 1 - 0.0065 * Position[2] / 288.15), 5.255877);

        // Specific force in body axes, m/s^2: what an accelerometer measures.
        public double[] SpecificForce()
        {
            return RotateInverse(Q, new[] { Acceleration[0], Acceleration[1], Acceleration[2] + Get("env.gravity") });
        }

        public double Gauss()
        {
            if(!On("noise.enabled"))
            {
                return 0;
            }
            return Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble());
        }

        private void Tick()
        {
            try
            {
                tick++;
                DrainCommands();
                while(schedule.Count > 0 && schedule[0].Item1 <= tick * TickSeconds + 1e-9)
                {
                    var item = schedule[0];
                    schedule.RemoveAt(0);
                    Apply(item.Item2, item.Item3);
                    Send("{\"type\":\"setting\",\"key\":\"" + item.Item2 + "\",\"value\":" + F(item.Item3) + ",\"by\":\"scenario\"}");
                    if(schedule.Count == 0)
                    {
                        Send("{\"type\":\"scenario\",\"state\":\"done\",\"t\":" + F(tick * TickSeconds) + "}");
                    }
                }
                StepMotion(TickSeconds);
                foreach(var device in Devices)
                {
                    device.Tick(TickSeconds);
                }
                if(tick % 20 == 0)
                {
                    FlushStreams();
                    SendState();
                }
            }
            catch(Exception e)
            {
                Diagnose("error", "engine", "Internal simulator error: " + e.Message + " " + e.StackTrace);
            }
        }

        private void StepMotion(double dt)
        {
            var axes = new[] { "x", "y", "z" };
            var error = new double[3];
            for(var i = 0; i < 3; i++)
            {
                Settings["pose." + axes[i]] += Get("velocity." + axes[i]) * dt;
                error[i] = Get("pose." + axes[i]) - Position[i];
            }
            var distance = Norm(error);
            var limit = Get("motion.max_accel");
            var speed = Math.Min(Get("motion.max_speed"), Math.Min(4 * distance, Math.Sqrt(limit * distance)));
            var change = new double[3];
            for(var i = 0; i < 3; i++)
            {
                var wanted = (distance > 1e-9 ? error[i] / distance * speed : 0) + Get("velocity." + axes[i]);
                change[i] = 20 * (wanted - Velocity[i]);
            }
            var size = Norm(change);
            for(var i = 0; i < 3; i++)
            {
                Acceleration[i] = size > limit ? change[i] * limit / size : change[i];
                Velocity[i] += Acceleration[i] * dt;
                Position[i] += Velocity[i] * dt;
            }
            if(distance < 1e-5 && Norm(Velocity) < 1e-4)
            {
                for(var i = 0; i < 3; i++)
                {
                    Position[i] = Get("pose." + axes[i]);
                    Velocity[i] = Acceleration[i] = 0;
                }
            }

            // Turn towards the target orientation along the shortest arc.
            var target = FromEuler(Get("pose.yaw") * D, Get("pose.pitch") * D, Get("pose.roll") * D);
            var turn = ToVector(Multiply(Conjugate(Q), target));
            var angle = Norm(turn);
            var angularLimit = Get("motion.max_angular_accel") * D;
            var rate = Math.Min(Get("motion.max_rate") * D, Math.Min(8 * angle, Math.Sqrt(angularLimit * angle)));
            var delta = new double[3];
            for(var i = 0; i < 3; i++)
            {
                delta[i] = 40 * ((angle > 1e-12 ? turn[i] / angle * rate : 0) - commandedRate[i]);
            }
            var deltaSize = Norm(delta);
            for(var i = 0; i < 3; i++)
            {
                commandedRate[i] += (deltaSize > angularLimit ? delta[i] * angularLimit / deltaSize : delta[i]) * dt;
            }
            var previous = Q;
            if(angle < 1e-7 && Norm(commandedRate) < 1e-5)
            {
                Q = target;
                commandedRate = new double[3];
            }
            else
            {
                Q = Normalize(Multiply(Q, FromVector(commandedRate[0] * dt, commandedRate[1] * dt, commandedRate[2] * dt)));
            }
            var moved = ToVector(Multiply(Conjugate(previous), Q));
            for(var i = 0; i < 3; i++)
            {
                Rate[i] = moved[i] / dt;
            }
        }

        public void ResetScene()
        {
            foreach(var key in Defaults.Keys.Where(k => k.StartsWith("pose.") || k.StartsWith("velocity.")))
            {
                Settings[key] = Defaults[key];
            }
            SnapToTarget();
        }

        private void SnapToTarget()
        {
            Position = new[] { Get("pose.x"), Get("pose.y"), Get("pose.z") };
            Velocity = new double[3];
            Acceleration = new double[3];
            commandedRate = new double[3];
            Rate = new double[3];
            Q = FromEuler(Get("pose.yaw") * D, Get("pose.pitch") * D, Get("pose.roll") * D);
        }

        // --------------------------------------------------- quaternion helpers

        public static double[] FromEuler(double yaw, double pitch, double roll)
        {
            var z = new[] { Math.Cos(yaw / 2), 0, 0, Math.Sin(yaw / 2) };
            var x = new[] { Math.Cos(pitch / 2), Math.Sin(pitch / 2), 0, 0 };
            var y = new[] { Math.Cos(roll / 2), 0, Math.Sin(roll / 2), 0 };
            return Multiply(Multiply(z, x), y);
        }

        public static double[] ToEuler(double[] q)       // yaw, pitch, roll
        {
            double w = q[0], x = q[1], y = q[2], z = q[3];
            var r21 = 2 * (y * z + w * x);
            return new[]
            {
                Math.Atan2(-2 * (x * y - w * z), 1 - 2 * (x * x + z * z)),
                Math.Asin(Math.Max(-1, Math.Min(1, r21))),
                Math.Atan2(-2 * (x * z - w * y), 1 - 2 * (x * x + y * y)),
            };
        }

        public static double[] Multiply(double[] a, double[] b)
        {
            return new[]
            {
                a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
                a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
                a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
                a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
            };
        }

        public static double[] Conjugate(double[] q) => new[] { q[0], -q[1], -q[2], -q[3] };

        public static double[] RotateInverse(double[] q, double[] v)
        {
            var r = Multiply(Multiply(Conjugate(q), new[] { 0, v[0], v[1], v[2] }), q);
            return new[] { r[1], r[2], r[3] };
        }

        private static double[] ToVector(double[] q)     // rotation vector, shortest way
        {
            var sign = q[0] < 0 ? -1 : 1;
            var s = Math.Sqrt(q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
            var scale = s < 1e-12 ? 2 * sign : sign * 2 * Math.Atan2(s, Math.Abs(q[0])) / s;
            return new[] { q[1] * scale, q[2] * scale, q[3] * scale };
        }

        private static double[] FromVector(double x, double y, double z)
        {
            var angle = Math.Sqrt(x * x + y * y + z * z);
            var scale = angle < 1e-12 ? 0.5 : Math.Sin(angle / 2) / angle;
            return new[] { Math.Cos(angle / 2), x * scale, y * scale, z * scale };
        }

        private static double[] Normalize(double[] q)
        {
            var n = Math.Sqrt(q.Sum(v => v * v));
            return q.Select(v => v / n).ToArray();
        }

        private static double Norm(double[] v) => Math.Sqrt(v.Sum(x => x * x));

        // ------------------------------------------------------------- outputs

        public void Uart(byte value)
        {
            lock(uart)
            {
                uart.Append(value < 0x80 ? (char)value : '\uFFFD');
            }
        }

        public void Bus(string bus, string device, string kind, string detail, bool ok)
        {
            int n;
            busCounts.TryGetValue(bus + "/" + device, out n);
            busCounts[bus + "/" + device] = n + 1;
            // Keep the stream small: at most 10 entries per 20 ms, failures always first class.
            if(busLog.Count < 10 || (!ok && busLog.Count < 20))
            {
                busLog.Add("{\"t\":" + F(Now) + ",\"bus\":\"" + bus + "\",\"device\":" + J(device) + ",\"kind\":" + J(kind)
                    + ",\"detail\":" + J(detail) + ",\"ok\":" + (ok ? "true" : "false") + "}");
            }
        }

        // Reported once per distinct message until the next power-on.
        public void Diagnose(string level, string source, string message)
        {
            lock(reported)
            {
                if(!reported.Add(source + message))
                {
                    return;
                }
            }
            Send("{\"type\":\"diagnostic\",\"t\":" + F(tick * TickSeconds) + ",\"level\":\"" + level + "\",\"source\":" + J(source)
                + ",\"message\":" + J(message) + "}");
        }

        public Func<string> ServoState = () => "null";
        public Func<string> ClockState = () => "null";
        public Func<bool> Led = () => false;

        private void FlushStreams()
        {
            string text;
            lock(uart)
            {
                text = uart.ToString();
                uart.Clear();
            }
            if(text.Length > 0)
            {
                Send("{\"type\":\"uart\",\"t\":" + F(tick * TickSeconds) + ",\"text\":" + J(text) + "}");
            }
            if(busLog.Count > 0)
            {
                Send("{\"type\":\"bus\",\"items\":[" + string.Join(",", busLog) + "],\"counts\":{"
                    + string.Join(",", busCounts.Select(x => J(x.Key) + ":" + x.Value)) + "}}");
                busLog.Clear();
            }
        }

        private void SendState()
        {
            var e = ToEuler(Q);
            var f = SpecificForce();
            Send("{\"type\":\"state\",\"t\":" + F(tick * TickSeconds)
                + ",\"position\":" + A(Position) + ",\"velocity\":" + A(Velocity) + ",\"acceleration\":" + A(Acceleration)
                + ",\"quaternion\":" + A(Q) + ",\"yaw\":" + F(e[0] / D) + ",\"pitch\":" + F(e[1] / D) + ",\"roll\":" + F(e[2] / D)
                + ",\"rate\":" + A(Rate.Select(x => x / D).ToArray()) + ",\"force\":" + A(f)
                + ",\"pressure\":" + F(Pressure) + ",\"temperature\":" + F(Get("env.temperature"))
                + ",\"servo\":" + ServoState() + ",\"clock\":" + ClockState() + ",\"led\":" + (Led() ? "true" : "false") + "}");
        }

        public static string F(double v) => double.IsNaN(v) || double.IsInfinity(v) ? "null" : Math.Round(v, 7).ToString("R", CultureInfo.InvariantCulture);

        public static string A(double[] v) => "[" + string.Join(",", v.Select(F)) + "]";

        public static string J(string s)
        {
            var b = new StringBuilder("\"");
            foreach(var c in s)
            {
                if(c == '"' || c == '\\') { b.Append('\\').Append(c); }
                else if(c < 32) { b.Append("\\u").Append(((int)c).ToString("x4")); }
                else { b.Append(c); }
            }
            return b.Append('"').ToString();
        }

        // ------------------------------------------------------------ commands

        // Called from the platform script once everything is wired up.
        public void Open(int port, string sdImage)
        {
            Devices.OfType<SdCard>().Single().Insert(sdImage);
            var listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start();
            new Thread(() =>
            {
                while(true)
                {
                    Serve(listener.AcceptTcpClient());
                }
            }) { IsBackground = true, Name = "FlightLab link" }.Start();
        }

        private void Serve(TcpClient connection)
        {
            connection.NoDelay = true;
            var stream = connection.GetStream();
            var outgoing = new BlockingCollection<string>(100000);
            output = outgoing;
            new Thread(() =>
            {
                try
                {
                    foreach(var line in outgoing.GetConsumingEnumerable())
                    {
                        var bytes = Encoding.UTF8.GetBytes(line + "\n");
                        stream.Write(bytes, 0, bytes.Length);
                    }
                }
                catch(Exception) { }
            }) { IsBackground = true, Name = "FlightLab output" }.Start();
            Send("{\"type\":\"hello\",\"protocol\":1,\"settings\":{" + string.Join(",", Settings.Select(x => J(x.Key) + ":" + F(x.Value))) + "}}");
            try
            {
                var reader = new StreamReader(stream, Encoding.UTF8);
                string line;
                while((line = reader.ReadLine()) != null)
                {
                    Handle(line);
                }
            }
            catch(IOException) { }
            outgoing.CompleteAdding();
            // The backend is the only client. Without it there is nothing left to simulate for.
            Environment.Exit(0);
        }

        private void Send(string line)
        {
            var o = output;
            if(o != null && !o.IsAddingCompleted)
            {
                o.TryAdd(line);
            }
        }

        // Command format: "<id> <verb> <arguments>". Every command is acknowledged by id.
        private void Handle(string line)
        {
            var parts = line.Split(new[] { ' ' }, 3);
            var id = parts[0];
            var verb = parts.Length > 1 ? parts[1] : "";
            var rest = parts.Length > 2 ? parts[2] : "";
            try
            {
                switch(verb)
                {
                case "set":                      // key value [key value ...], applied together
                case "schedule":                 // time key value, relative to now
                case "unschedule":
                    if(verb == "set") { ParsePairs(rest); }
                    commands.Enqueue(Tuple.Create(id, verb, rest));
                    if(!running) { DrainCommands(); SendState(); }
                    return;
                case "load":                     // new firmware: full power cycle
                    if(!File.Exists(rest)) { throw new ArgumentException("No such ELF file: " + rest); }
                    WhilePaused(() => { firmware = rest; PowerCycle(); });
                    break;
                case "reset":
                    WhilePaused(() =>
                    {
                        if(rest == "mcu") { machine.Reset(); }
                        else if(rest == "power") { PowerCycle(); }
                        else if(rest == "scene") { ResetScene(); }
                        else { throw new ArgumentException("Unknown reset: " + rest); }
                        SendState();
                    });
                    break;
                case "run":
                    if(firmware == null) { throw new InvalidOperationException("No firmware loaded"); }
                    running = true;
                    EmulationManager.Instance.CurrentEmulation.StartAll();
                    break;
                case "pause":
                    PauseAll();
                    running = false;
                    DrainCommands();
                    FlushStreams();
                    SendState();
                    break;
                case "ping":
                    break;
                default:
                    throw new ArgumentException("Unknown command: " + verb);
                }
                Ack(id, null);
            }
            catch(Exception e)
            {
                Ack(id, e.Message);
            }
        }

        private void Ack(string id, string error)
        {
            Send("{\"type\":\"ack\",\"id\":" + id + ",\"ok\":" + (error == null ? "true" : "false") + ",\"running\":" + (running ? "true" : "false")
                + ",\"t\":" + F(tick * TickSeconds) + (error == null ? "" : ",\"error\":" + J(error)) + "}");
        }

        private List<KeyValuePair<string, double>> ParsePairs(string text)
        {
            var words = text.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            if(words.Length == 0 || words.Length % 2 != 0) { throw new ArgumentException("Expected key value pairs"); }
            var pairs = new List<KeyValuePair<string, double>>();
            for(var i = 0; i < words.Length; i += 2)
            {
                if(!Defaults.ContainsKey(words[i])) { throw new ArgumentException("Unknown setting: " + words[i]); }
                var value = double.Parse(words[i + 1], CultureInfo.InvariantCulture);
                if(double.IsNaN(value) || double.IsInfinity(value)) { throw new ArgumentException("Value must be finite: " + words[i]); }
                pairs.Add(new KeyValuePair<string, double>(words[i], value));
            }
            return pairs;
        }

        private void DrainCommands()
        {
            lock(commandSync)
            {
                Tuple<string, string, string> c;
                while(commands.TryDequeue(out c))
                {
                    try
                    {
                        if(c.Item2 == "set")
                        {
                            foreach(var pair in ParsePairs(c.Item3)) { Apply(pair.Key, pair.Value); }
                        }
                        else if(c.Item2 == "unschedule")
                        {
                            schedule.Clear();
                        }
                        else
                        {
                            var space = c.Item3.IndexOf(' ');
                            var at = tick * TickSeconds + double.Parse(c.Item3.Substring(0, space), CultureInfo.InvariantCulture);
                            foreach(var pair in ParsePairs(c.Item3.Substring(space + 1)))
                            {
                                var index = schedule.FindIndex(x => x.Item1 > at);
                                schedule.Insert(index < 0 ? schedule.Count : index, Tuple.Create(at, pair.Key, pair.Value));
                            }
                        }
                        Ack(c.Item1, null);
                    }
                    catch(Exception e)
                    {
                        Ack(c.Item1, e.Message);
                    }
                }
            }
        }

        private void Apply(string key, double value)
        {
            var old = Settings[key];
            Settings[key] = value;
            if(key == "noise.seed") { random = new Random((int)value); }
            if(key.EndsWith(".power") && old == 0 && value != 0)
            {
                Devices.First(d => key == d.Key + ".power").PowerOn();
            }
        }

        private void PauseAll() { EmulationManager.Instance.CurrentEmulation.PauseAll(); }

        private void WhilePaused(Action action)
        {
            PauseAll();
            try
            {
                action();
            }
            finally
            {
                if(running) { EmulationManager.Instance.CurrentEmulation.StartAll(); }
            }
        }

        // Everything back to t = 0: MCU, modules and motion. Settings and the SD card are kept.
        private void PowerCycle()
        {
            FlushStreams();
            lock(reported) { reported.Clear(); }
            schedule.Clear();
            busCounts.Clear();
            tick = 0;
            timeBase = machine.ElapsedVirtualTime.TimeElapsed.TotalSeconds;
            ticker.Value = 0;
            random = new Random((int)Get("noise.seed"));
            SnapToTarget();
            foreach(var device in Devices) { device.Restart(); }
            machine.Reset();
            SendState();
        }

        private void LoadFirmware()
        {
            if(firmware == null) { return; }
            machine.SystemBus.LoadELF(firmware);
        }

        public static readonly double D = Math.PI / 180;

        private double[] commandedRate = new double[3];
        private double timeBase;
        private long tick;
        private volatile bool running;
        private string firmware;
        private Random random = new Random(1);
        private volatile BlockingCollection<string> output;

        private readonly IMachine machine;
        private readonly LimitTimer ticker;
        private readonly object commandSync = new object();
        private readonly HashSet<string> reported = new HashSet<string>();
        private readonly StringBuilder uart = new StringBuilder();
        private readonly List<string> busLog = new List<string>();
        private readonly Dictionary<string, int> busCounts = new Dictionary<string, int>();
        private readonly List<Tuple<double, string, double>> schedule = new List<Tuple<double, string, double>>();
        private readonly ConcurrentQueue<Tuple<string, string, string>> commands = new ConcurrentQueue<Tuple<string, string, string>>();
    }
}
