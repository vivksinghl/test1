// The five modules on the bench. Each one answers only through its real interface.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

using Antmicro.Renode.Core;

namespace Antmicro.Renode.Peripherals.FlightLab
{
    // GY-521 board. Registers: InvenSense RM-MPU-6000A-00, figures: PS-MPU-6000A-00.
    // Mounted with its printed Y arrow pointing forward, so sensor axes equal body axes.
    public class Mpu6050 : BenchDevice, II2cDevice
    {
        public Mpu6050(World world, L4I2c bus) : base(world, "mpu6050") { bus.Devices.Add(this); PowerOn(); }

        public string Label => "MPU6050";

        public bool Responds(int address) => Alive && address == (World.On("mpu6050.ad0") ? 0x69 : 0x68);

        public override void PowerOn()
        {
            Array.Clear(r, 0, r.Length);
            r[PWR_MGMT_1] = 0x40;                 // asleep after power-up
            r[WHO_AM_I] = 0x68;
            divider = 0;
            Array.Clear(filtered, 0, 6);
            settled = false;
        }

        public override void Tick(double dt)
        {
            if(!Alive || (r[PWR_MGMT_1] & 0x40) != 0) { settled = false; return; }
            var f = World.SpecificForce();
            var input = new double[6];
            for(var i = 0; i < 3; i++)
            {
                input[i] = f[i] / 9.80665;                          // g
                input[i + 3] = World.Rate[i] / World.D + World.Get("mpu6050.gyro_bias_" + "xyz"[i]);   // deg/s
            }
            // The digital low-pass filter, approximated by one pole at its documented bandwidth.
            double[] accelBandwidth = { 260, 184, 94, 44, 21, 10, 5, 260 };
            double[] gyroBandwidth = { 256, 188, 98, 42, 20, 10, 5, 256 };
            var dlpf = r[CONFIG] & 7;
            for(var i = 0; i < 6; i++)
            {
                var k = 1 - Math.Exp(-2 * Math.PI * (i < 3 ? accelBandwidth : gyroBandwidth)[dlpf] * dt);
                filtered[i] = settled ? filtered[i] + k * (input[i] - filtered[i]) : input[i];
            }
            settled = true;
            if(++divider <= r[SMPLRT_DIV]) { return; }              // 1 kHz base rate
            divider = 0;
            if(World.On("mpu6050.stuck")) { return; }

            var accelScale = 16384.0 / (1 << ((r[ACCEL_CONFIG] >> 3) & 3));
            var gyroScale = 131.0 / (1 << ((r[GYRO_CONFIG] >> 3) & 3));
            for(var i = 0; i < 3; i++)
            {
                Put(0x3B + 2 * i, (filtered[i] + 0.004 * World.Gauss()) * accelScale);
                Put(0x43 + 2 * i, (filtered[i + 3] + 0.05 * World.Gauss()) * gyroScale);
            }
            Put(0x41, (World.Get("env.temperature") - 36.53) * 340);
            r[INT_STATUS] |= 1;
        }

        public void Start(bool read) { first = !read; }

        public bool WriteByte(byte value)
        {
            if(first) { first = false; pointer = value & 0x7F; return true; }
            Write(pointer, value);
            pointer = (pointer + 1) & 0x7F;
            return true;
        }

        public byte ReadByte()
        {
            var value = r[pointer];
            if(pointer == INT_STATUS) { r[INT_STATUS] = 0; }
            pointer = (pointer + 1) & 0x7F;
            return value;
        }

        public void Stop() { }

        private void Write(int register, byte value)
        {
            switch(register)
            {
            case SMPLRT_DIV:
            case CONFIG:
            case GYRO_CONFIG:
            case ACCEL_CONFIG:
            case INT_PIN_CFG:
            case INT_ENABLE:
                if(register == INT_ENABLE && value != 0)
                {
                    World.Diagnose("warning", "MPU6050", "The INT pin is not wired in this build. Poll INT_STATUS or read at a fixed rate.");
                }
                if((register == GYRO_CONFIG || register == ACCEL_CONFIG) && (value & 0xE0) != 0)
                {
                    World.Diagnose("error", "MPU6050", "Sensor self-test is not simulated.");
                }
                r[register] = value;
                break;
            case PWR_MGMT_1:
                if((value & 0x80) != 0) { PowerOn(); }
                else { r[register] = value; }
                break;
            default:
                if(value != 0)
                {
                    World.Diagnose("error", "MPU6050", "Register 0x" + register.ToString("X2") + " is not simulated. Writing 0x" + value.ToString("X2") + " had no effect.");
                }
                break;
            }
        }

        private void Put(int register, double value)
        {
            var v = (short)Math.Max(-32768, Math.Min(32767, Math.Round(value)));
            r[register] = (byte)(v >> 8);
            r[register + 1] = (byte)v;
        }

        private const int SMPLRT_DIV = 0x19, CONFIG = 0x1A, GYRO_CONFIG = 0x1B, ACCEL_CONFIG = 0x1C;
        private const int INT_PIN_CFG = 0x37, INT_ENABLE = 0x38, INT_STATUS = 0x3A, PWR_MGMT_1 = 0x6B, WHO_AM_I = 0x75;
        private readonly byte[] r = new byte[128];
        private readonly double[] filtered = new double[6];
        private bool first, settled;
        private int pointer, divider;
    }

    // Bosch BST-BMP280-DS001. The chip delivers raw counts; firmware compensates them.
    public class Bmp280 : BenchDevice, II2cDevice
    {
        public Bmp280(World world, L4I2c bus) : base(world, "bmp280") { bus.Devices.Add(this); PowerOn(); }

        public string Label => "BMP280";

        public bool Responds(int address) => Alive && address == (World.On("bmp280.sdo") ? 0x77 : 0x76);

        public override void PowerOn()
        {
            control = config = 0;
            pressure = temperature = 0x80000;
            measuring = false;
            wait = 0;
            filterReady = false;
        }

        public override void Tick(double dt)
        {
            var mode = control & 3;
            if(!Alive || mode == 0) { measuring = false; wait = 0; return; }
            wait -= dt;
            if(wait > 1e-9) { return; }
            if(!measuring)
            {
                measuring = true;                                    // maximum times, datasheet 3.8.1
                var t = Oversampling(control >> 5);
                var p = Oversampling(control >> 2);
                wait += 0.00125 + 0.0023 * t + (p > 0 ? 0.0023 * p + 0.000575 : 0);
                return;
            }
            measuring = false;
            Convert();
            if(mode != 3) { control &= 0xFC; return; }               // forced mode: one shot, then sleep
            double[] standby = { 0.0005, 0.0625, 0.125, 0.25, 0.5, 1, 2, 4 };
            wait += standby[config >> 5];
        }

        private void Convert()
        {
            if(World.On("bmp280.stuck")) { return; }
            var t = Oversampling(control >> 5);
            var p = Oversampling(control >> 2);
            double rawT = 0x80000, rawP = 0x80000;
            if(World.On("bmp280.raw_override"))
            {
                rawT = World.Get("bmp280.raw_temperature");
                rawP = World.Get("bmp280.raw_pressure");
            }
            else
            {
                var celsius = Math.Max(-40, Math.Min(85, World.Get("env.temperature") + 0.005 * World.Gauss()));
                var pascal = Math.Max(30000, Math.Min(110000, World.Pressure + 1.3 * World.Gauss()));
                if(World.Pressure < 30000 || World.Pressure > 110000)
                {
                    World.Diagnose("warning", "BMP280", "Pressure is outside the sensor's 300-1100 hPa range. Readings are clamped.");
                }
                if(t > 0) { rawT = Solve(x => Temperature(x), celsius, true); }
                var fine = Fine(rawT);
                if(p > 0) { rawP = Solve(x => PressureFrom(x, fine), pascal, false); }
            }
            var filter = 1 << Math.Min(4, (config >> 2) & 7);
            if(filter > 1 && filterReady)
            {
                rawT = (temperature * (filter - 1) + rawT) / filter;
                rawP = (pressure * (filter - 1) + rawP) / filter;
            }
            filterReady = true;
            temperature = Quantize(rawT, t, filter);
            pressure = Quantize(rawP, p, filter);
        }

        // Resolution is 16 bits plus one per oversampling step, or 20 bits with the filter on.
        private static int Quantize(double raw, int oversampling, int filter)
        {
            if(oversampling == 0) { return 0x80000; }
            var drop = filter > 1 ? 0 : 4 - (int)Math.Log(oversampling, 2);
            return ((int)Math.Round(raw / (1 << drop)) << drop) & 0xFFFFF;
        }

        private static int Oversampling(int bits)
        {
            bits &= 7;
            return bits == 0 ? 0 : 1 << (Math.Min(bits, 5) - 1);
        }

        // Datasheet floating-point compensation (section 8.1), inverted by bisection.
        // Firmware uses the separate 64-bit integer version, so the two check each other.
        private static double Fine(double adc)
        {
            var v1 = (adc / 16384.0 - T1 / 1024.0) * T2;
            var v2 = adc / 131072.0 - T1 / 8192.0;
            return v1 + v2 * v2 * T3;
        }

        private static double Temperature(double adc) => Fine(adc) / 5120.0;

        private static double PressureFrom(double adc, double fine)
        {
            var v1 = fine / 2.0 - 64000.0;
            var v2 = v1 * v1 * P[6] / 32768.0;
            v2 = v2 + v1 * P[5] * 2.0;
            v2 = v2 / 4.0 + P[4] * 65536.0;
            v1 = (P[3] * v1 * v1 / 524288.0 + P[2] * v1) / 524288.0;
            v1 = (1.0 + v1 / 32768.0) * P[1];
            var p = (1048576.0 - adc - v2 / 4096.0) * 6250.0 / v1;
            v1 = P[9] * p * p / 2147483648.0;
            v2 = p * P[8] / 32768.0;
            return p + (v1 + v2 + P[7]) / 16.0;
        }

        private static double Solve(Func<double, double> f, double target, bool rising)
        {
            double low = 0, high = 1048575;
            for(var i = 0; i < 40; i++)
            {
                var middle = (low + high) / 2;
                if(f(middle) < target == rising) { low = middle; } else { high = middle; }
            }
            return (low + high) / 2;
        }

        public void Start(bool read) { first = !read; }

        public bool WriteByte(byte value)
        {
            if(first) { first = false; pointer = value; return true; }
            switch(pointer)
            {
            case 0xE0: if(value == 0xB6) { PowerOn(); } break;
            case 0xF4:
                if((value & 3) != (control & 3)) { measuring = false; wait = 0; }
                control = value;
                break;
            case 0xF5: config = value; filterReady = false; break;
            default:
                World.Diagnose("error", "BMP280", "Register 0x" + pointer.ToString("X2") + " is read-only or does not exist. The write had no effect.");
                break;
            }
            first = true;                                            // writes come as address/value pairs
            return true;
        }

        public byte ReadByte()
        {
            var a = pointer++;
            if(a >= 0x88 && a < 0xA0)
            {
                var index = (a - 0x88) / 2;
                var word = index == 0 ? T1 : index == 1 ? T2 : index == 2 ? T3 : (int)P[index - 2];
                return (byte)(a % 2 == 0 ? word : word >> 8);
            }
            switch(a)
            {
            case 0xD0: return 0x58;
            case 0xF3: return (byte)(measuring ? 8 : 0);
            case 0xF4: return control;
            case 0xF5: return config;
            case 0xF7: return (byte)(pressure >> 12);
            case 0xF8: return (byte)(pressure >> 4);
            case 0xF9: return (byte)(pressure << 4);
            case 0xFA: return (byte)(temperature >> 12);
            case 0xFB: return (byte)(temperature >> 4);
            case 0xFC: return (byte)(temperature << 4);
            default: return 0;
            }
        }

        public void Stop() { }

        // Example calibration set from the datasheet. Every real chip has its own.
        private const int T1 = 27504, T2 = 26435, T3 = -1000;
        private static readonly double[] P = { 0, 36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000 };
        private byte control, config, pointer;
        private int pressure, temperature;
        private double wait;
        private bool measuring, first, filterReady;
    }

    // ATGM336H at its factory settings: 9600 baud, one set of NMEA sentences per second.
    public class Atgm336h : BenchDevice
    {
        public Atgm336h(IMachine machine, World world, L4Usart uart) : base(world, "gps")
        {
            this.uart = uart;
            timer = new OneShot(machine, this, "gps byte", SendNext);
            uart.Transmitted = (b, baud) =>
            {
                if(Alive) { World.Diagnose("warning", "GPS", "Commands sent to the GPS module are not simulated. It keeps its factory settings."); }
            };
            PowerOn();
        }

        public override void PowerOn()
        {
            timer.Stop();
            queue.Clear();
            fixAt = 0;
            hadSignal = true;
            lastSecond = -1;
        }

        public override void Tick(double dt)
        {
            if(!Alive) { queue.Clear(); return; }
            var ms = (long)Math.Round(World.Now * 1000);
            var signal = World.On("gps.signal");
            if(signal && !hadSignal) { fixAt = World.Now + World.Get("gps.reacquire_time"); }
            hadSignal = signal;
            var second = ms / 1000;
            if(ms % 1000 < 1 && second != lastSecond) { lastSecond = second; Report(signal && World.Now >= fixAt); }
        }

        private void Report(bool fix)
        {
            // Offsets in metres to degrees, on the WGS84 ellipsoid.
            var lat0 = World.Get("env.latitude") * World.D;
            var s = Math.Sin(lat0);
            var w = Math.Sqrt(1 - 0.00669437999 * s * s);
            var lat = World.Get("env.latitude") + World.Position[1] / (6378137.0 * (1 - 0.00669437999) / (w * w * w)) / World.D;
            var lon = World.Get("env.longitude") + World.Position[0] / (6378137.0 / w * Math.Cos(lat0)) / World.D;
            var altitude = World.Get("env.ground_elevation") + World.Position[2];
            var speed = Math.Sqrt(World.Velocity[0] * World.Velocity[0] + World.Velocity[1] * World.Velocity[1]);
            var course = (Math.Atan2(World.Velocity[0], World.Velocity[1]) / World.D + 360) % 360;
            var time = new DateTime(2026, 1, 1, 12, 0, 0).AddSeconds(Math.Round(World.Now));
            var clock = time.ToString("HHmmss", CultureInfo.InvariantCulture) + ".000";
            var where = fix ? Angle(lat, 2, "N", "S") + "," + Angle(lon, 3, "E", "W") : ",,,";
            Queue("GNGGA," + clock + "," + where + "," + (fix ? "1,09,0.9," + N(altitude, "0.0") + ",M,0.0,M" : "0,00,25.5,,,,") + ",,");
            Queue("GNGSA,A," + (fix ? "3,02,05,12,15,18,21,24,29,31,,,,1.6,0.9,1.3" : "1,,,,,,,,,,,,,25.5,25.5,25.5"));
            Queue("GNRMC," + clock + "," + (fix ? "A" : "V") + "," + where + "," + (fix ? N(speed / 0.514444, "0.00") + "," + N(course, "0.00") : ",") +
                "," + time.ToString("ddMMyy", CultureInfo.InvariantCulture) + ",,," + (fix ? "A" : "N"));
        }

        private static string N(double v, string format) => v.ToString(format, CultureInfo.InvariantCulture);

        private static string Angle(double value, int digits, string positive, string negative)
        {
            var tenThousandths = (long)Math.Round(Math.Abs(value) * 600000);      // minutes with 4 decimals
            var degrees = tenThousandths / 600000;
            return degrees.ToString(new string('0', digits)) + N((tenThousandths % 600000) / 10000.0, "00.0000") + "," + (value < 0 ? negative : positive);
        }

        private void Queue(string body)
        {
            var sum = body.Aggregate(0, (a, c) => a ^ c);
            var line = "$" + body + "*" + sum.ToString("X2");
            World.Bus("USART1", "GPS", "nmea", line, true);
            var idle = queue.Count == 0;
            foreach(var b in Encoding.ASCII.GetBytes(line + "\r\n")) { queue.Enqueue(b); }
            if(idle) { timer.Start(10 / World.Get("gps.baud")); }
        }

        private void SendNext()
        {
            if(queue.Count == 0) { return; }
            var b = queue.Dequeue();
            if(Alive) { uart.Receive(b, World.Get("gps.baud")); }
            if(queue.Count > 0) { timer.Start(10 / World.Get("gps.baud")); }
        }

        private double fixAt;
        private bool hadSignal = true;
        private long lastSecond = -1;
        private readonly Queue<byte> queue = new Queue<byte>();
        private readonly L4Usart uart;
        private readonly OneShot timer;
    }

    // SDHC card in SPI mode. SD Physical Layer Simplified Specification, chapter 7.
    public class SdCard : BenchDevice, ISpiDevice
    {
        public SdCard(World world, L4Spi bus, L4Gpio port) : base(world, "sd")
        {
            bus.Device = this;
            this.port = port;
            port.Changed += () =>
            {
                var now = !(port.Drives(12) && !port.Level(12));
                if(now && !deselected) { Deselect(); }
                deselected = now;
            };
            PowerOn();
        }

        public void Insert(string path)
        {
            if(image != null) { image.Dispose(); }
            // No buffering: every accepted block is in the file before the card reports success.
            image = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite, 1);
            blocks = image.Length / 512;
        }

        public override void PowerOn()
        {
            spiMode = ready = appCommand = false;
            clocks = 0;
            initStarted = -1;
            state = State.Command;
            frame.Clear();
            output.Clear();
            busyUntil = 0;
        }

        private void Deselect()
        {
            frame.Clear();
            output.Clear();
            if(state != State.Command) { state = State.Command; }
        }

        public byte Exchange(byte value, double clock)
        {
            if(!Alive) { return 0xFF; }
            if(deselected)
            {
                clocks += 8;
                return 0xFF;
            }
            if(clock > 25e6) { World.Diagnose("warning", "SD", "SPI clock is " + clock / 1e6 + " MHz. SD cards allow at most 25 MHz in SPI mode."); }
            if(!ready && clock > 400e3 && spiMode) { World.Diagnose("warning", "SD", "SPI clock is above 400 kHz during card identification. Some cards will not start."); }

            // Full duplex: what the card sends now was decided by earlier bytes.
            byte answer = 0xFF;
            if(output.Count > 0) { answer = output.Dequeue(); }
            else if(busyUntil > 0)
            {
                if(World.Now < busyUntil) { return 0x00; }
                busyUntil = 0;
            }
            else if(state == State.Read && World.Now >= dataAt)
            {
                SendBlock();
                answer = output.Dequeue();
            }

            if(state == State.WriteToken)
            {
                if(value == 0xFE || value == 0xFC) { state = State.WriteData; incoming = 0; }
                else if(value == 0xFD && multiple) { state = State.Command; busyUntil = World.Now + World.Get("sd.write_busy_us") * 1e-6; }
                return answer;
            }
            if(state == State.WriteData)
            {
                if(incoming < 512) { buffer[incoming] = value; }
                if(++incoming == 514) { AcceptBlock(); }
                return answer;
            }
            if(frame.Count > 0 || (value & 0xC0) == 0x40)
            {
                frame.Add(value);
                if(frame.Count == 6) { Execute(); frame.Clear(); }
            }
            return answer;
        }

        private void SendBlock()
        {
            image.Seek(address * 512, SeekOrigin.Begin);
            var data = new byte[512];
            image.Read(data, 0, 512);
            output.Enqueue(0xFE);
            Emit(data);
            World.Bus("SPI2", "SD", "read", "block " + address, true);
            address++;
            if(multiple) { dataAt = World.Now + AccessTime; if(address >= blocks) { state = State.Command; } }
            else { state = State.Command; }
        }

        private void AcceptBlock()
        {
            state = multiple ? State.WriteToken : State.Command;
            if(World.On("sd.write_fail"))
            {
                output.Enqueue(0x0D);                                // data response: write error
                World.Bus("SPI2", "SD", "write", "block " + address + ": write error (injected fault)", false);
                return;
            }
            image.Seek(address * 512, SeekOrigin.Begin);
            image.Write(buffer, 0, 512);
            image.Flush();
            World.Bus("SPI2", "SD", "write", "block " + address, true);
            address++;
            output.Enqueue(0xE5);                                    // accepted
            busyUntil = World.Now + World.Get("sd.write_busy_us") * 1e-6;
        }

        private void Execute()
        {
            var index = frame[0] & 0x3F;
            var argument = ((uint)frame[1] << 24) | ((uint)frame[2] << 16) | ((uint)frame[3] << 8) | frame[4];
            var wasApp = appCommand;
            appCommand = false;
            output.Clear();
            if(!spiMode)
            {
                // Before CMD0 the card is in SD bus mode, where CRC is mandatory.
                if(index != 0) { return; }
                if(clocks < 74) { World.Diagnose("error", "SD", "CMD0 came before 74 clocks with CS high. The card ignored it."); return; }
                if(frame[5] != 0x95) { World.Diagnose("error", "SD", "CMD0 had a wrong CRC. The card ignored it."); return; }
            }
            output.Enqueue(0xFF);                                    // one byte of response delay
            var idle = (byte)(ready ? 0 : 1);
            if(wasApp && index == 41)
            {
                // Real cards need some time here, so firmware has to poll.
                if(initStarted < 0) { initStarted = World.Now; }
                if(World.Now - initStarted > 0.02) { ready = true; }
                output.Enqueue((byte)(ready ? 0 : 1));
                return;
            }
            switch(index)
            {
            case 0: spiMode = true; ready = false; initStarted = -1; state = State.Command; output.Enqueue(1); return;
            case 8:
                if(frame[5] != 0x87 && argument == 0x1AA) { output.Enqueue((byte)(idle | 8)); return; }
                output.Enqueue(idle);
                Raw(0, 0, (byte)((argument >> 8) & 0xF), (byte)argument);
                return;
            case 55: appCommand = true; output.Enqueue(idle); return;
            case 58: output.Enqueue(idle); Raw((byte)(ready ? 0xC0 : 0x00), 0xFF, 0x80, 0x00); return;
            case 59: output.Enqueue(idle); return;
            }
            if(!ready) { output.Enqueue(5); return; }                // illegal while idle
            switch(index)
            {
            case 9:                                                  // CSD version 2
            {
                var size = (uint)(blocks / 1024 - 1);
                var csd = new byte[] { 0x40, 0x0E, 0x00, 0x32, 0x5B, 0x59, 0x00, (byte)(size >> 16), (byte)(size >> 8), (byte)size, 0x7F, 0x80, 0x0A, 0x40, 0x00, 0x01 };
                Register(csd);
                return;
            }
            case 10: Register(new byte[] { 0, 0x46, 0x4C, 0x53, 0x49, 0x4D, 0x33, 0x32, 0x10, 0, 0, 0, 1, 0x01, 0xA1, 0x01 }); return;
            case 12: state = State.Command; output.Enqueue(0); return;
            case 13: output.Enqueue(0); output.Enqueue(0); return;
            case 16: output.Enqueue((byte)(argument == 512 ? 0 : 0x40)); return;
            case 17:
            case 18:
                if(argument >= blocks) { output.Enqueue(0x40); return; }
                output.Enqueue(0);
                address = argument;
                multiple = index == 18;
                dataAt = World.Now + AccessTime;
                state = State.Read;
                return;
            case 24:
            case 25:
                if(argument >= blocks) { output.Enqueue(0x40); return; }
                output.Enqueue(0);
                address = argument;
                multiple = index == 25;
                state = State.WriteToken;
                return;
            default:
                World.Diagnose("error", "SD", (wasApp ? "ACMD" : "CMD") + index + " is not simulated. The card answered \"illegal command\".");
                output.Enqueue(4);
                return;
            }
        }

        private void Register(byte[] data) { output.Enqueue(0); output.Enqueue(0xFF); output.Enqueue(0xFE); Emit(data); }

        private void Emit(byte[] data)
        {
            var crc = 0;
            foreach(var b in data)
            {
                output.Enqueue(b);
                crc ^= b << 8;
                for(var i = 0; i < 8; i++) { crc = ((crc & 0x8000) != 0 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xFFFF; }
            }
            Raw((byte)(crc >> 8), (byte)crc);
        }

        private void Raw(params byte[] bytes) { foreach(var b in bytes) { output.Enqueue(b); } }

        private enum State { Command, Read, WriteToken, WriteData }

        private const double AccessTime = 100e-6;
        private State state;
        private bool spiMode, ready, appCommand, multiple;
        private bool deselected = true;
        private int clocks, incoming;
        private long address, blocks;
        private double initStarted, busyUntil, dataAt;
        private FileStream image;
        private readonly byte[] buffer = new byte[512];
        private readonly List<byte> frame = new List<byte>();
        private readonly Queue<byte> output = new Queue<byte>();
        private readonly L4Gpio port;
    }

    // SG90: follows the pulse width it receives, at a limited speed, between mechanical stops.
    public class Sg90 : BenchDevice
    {
        public Sg90(World world, L4Timer timer, L4Gpio port) : base(world, "servo")
        {
            timer.Pulse = (channel, period, high) =>
            {
                if(channel != 2 || !Alive) { return; }
                if(!port.Routed(7, 2))
                {
                    World.Diagnose("error", "SG90", "TIM3 runs, but PC7 is not set to alternate function 2. The servo gets no signal.");
                    return;
                }
                lastPulse = World.Now;
                periodUs = period * 1e6;
                pulseUs = high * 1e6;
                if(periodUs < 10000 || periodUs > 30000)
                {
                    World.Diagnose("warning", "SG90", "PWM period is " + Math.Round(periodUs) + " us. The SG90 expects 20 ms (50 Hz), so it does not follow this signal.");
                    valid = false;
                    return;
                }
                valid = true;
            };
            world.ServoState = () => "{\"pulse_us\":" + World.F(Signal ? pulseUs : 0) + ",\"period_us\":" + World.F(Signal ? periodUs : 0)
                + ",\"commanded\":" + (Signal && valid ? World.F(Wanted) : "null") + ",\"shaft\":" + World.F(shaft)
                + ",\"saturated\":" + (Signal && valid && (pulseUs < World.Get("servo.min_us") - 0.5 || pulseUs > World.Get("servo.max_us") + 0.5) ? "true" : "false") + "}";
        }

        // The shaft stays where it was: a servo has no spring.
        public override void PowerOn() { lastPulse = -1; valid = false; }

        public override void Restart() { PowerOn(); shaft = 90; }

        public override void Tick(double dt)
        {
            if(!Alive || !Signal || !valid) { return; }
            var step = World.Get("servo.speed") * dt;
            shaft += Math.Max(-step, Math.Min(step, Wanted - shaft));
        }

        private bool Signal => Alive && lastPulse >= 0 && World.Now - lastPulse < 0.1;

        private double Wanted
        {
            get
            {
                double min = World.Get("servo.min_us"), max = World.Get("servo.max_us");
                return Math.Max(0, Math.Min(180, 180 * (pulseUs - min) / Math.Max(1, max - min)));
            }
        }

        private double lastPulse = -1, pulseUs, periodUs, shaft = 90;
        private bool valid;
    }

    // ST-LINK virtual COM port: the PC end of the debug UART, at a fixed 115200 baud.
    public class StLinkConsole : IPeripheral
    {
        public StLinkConsole(World world, L4Usart uart)
        {
            uart.Transmitted = (value, baud) =>
            {
                if(Math.Abs(baud / 115200 - 1) > 0.04)
                {
                    world.Diagnose("error", "USART2", "Firmware sends at " + Math.Round(baud) + " baud but the serial monitor listens at 115200. Text arrives garbled.");
                    value = (byte)(value | 0x80);
                }
                world.Uart(value);
            };
        }
        public void Reset() { }
    }
}
