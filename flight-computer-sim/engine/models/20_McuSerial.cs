// STM32L476 communication peripherals and timers, as used by this board.
// Register layouts and flag behaviour follow RM0351.
using System;
using System.Collections.Generic;

using Antmicro.Renode.Core;
using Antmicro.Renode.Peripherals;
using Antmicro.Renode.Peripherals.Bus;
using Antmicro.Renode.Peripherals.Timers;
using Antmicro.Renode.Time;

namespace Antmicro.Renode.Peripherals.FlightLab
{
    // Common part: clock gate and pin routing checks.
    public abstract class L4Peripheral : IPeripheral
    {
        protected L4Peripheral(World world, L4Rcc rcc, string name, long enableRegister, int bit)
        {
            World = world;
            Rcc = rcc;
            Name = name;
            this.enableRegister = enableRegister;
            this.bit = bit;
            rcc.AttachReset(enableRegister - 0x20, bit, Reset);
        }

        public long Size => 0x400;

        public abstract void Reset();

        protected bool Clocked()
        {
            if(Rcc.Gate(enableRegister, bit)) { return true; }
            World.Diagnose("error", Name, "Firmware accessed " + Name + " before enabling its clock (__HAL_RCC_" + Name + "_CLK_ENABLE). The access was ignored, as on the chip.");
            return false;
        }

        protected bool Pin(L4Gpio port, string portName, int pin, int function, string signal)
        {
            if(port.Routed(pin, function)) { return true; }
            World.Diagnose("error", Name, Name + " " + signal + " is wired to P" + portName + pin + ", but firmware has not set that pin to alternate function " + function + ". Nothing reaches the wire.");
            return false;
        }

        protected readonly World World;
        protected readonly L4Rcc Rcc;
        protected readonly string Name;
        private readonly long enableRegister;
        private readonly int bit;
    }

    public class L4Usart : L4Peripheral, IDoubleWordPeripheral, IKnownSize
    {
        public L4Usart(IMachine machine, World world, L4Rcc rcc, L4Gpio port, string name, string portName, int tx, int rx, int function,
            long enableRegister, int bit, int clockShift, bool apb2 = false) : base(world, rcc, name, enableRegister, bit)
        {
            this.port = port;
            this.portName = portName;
            this.tx = tx;
            this.rx = rx;
            this.function = function;
            this.clockShift = clockShift;
            this.apb2 = apb2;
            shifter = new OneShot(machine, this, name + " tx", Shifted);
            idleTimer = new OneShot(machine, this, name + " idle", () => { isr |= IDLE; Update(); });
            Reset();
        }

        public GPIO IRQ { get; } = new GPIO();

        // Bytes that appear on the TX pin, with the baud rate they were sent at.
        public Action<byte, double> Transmitted = (b, baud) => { };

        public override void Reset()
        {
            cr1 = cr2 = cr3 = brr = rtor = gtpr = 0;
            isr = TXE | TC;
            shifting = false;
            pending = null;
            shifter.Stop();
            idleTimer.Stop();
            IRQ.Unset();
        }

        public double Baud
        {
            get
            {
                var clock = Rcc.KernelClock(clockShift, apb2 ? Rcc.Pclk2 : Rcc.Pclk1);
                if(brr < 16) { return 0; }
                return (cr1 & (1u << 15)) != 0 ? 2 * clock / ((brr & 0xFFF0) | ((brr & 7) << 1)) : clock / brr;
            }
        }

        // A byte arriving on the RX pin.
        public void Receive(byte value, double baud)
        {
            if((cr1 & (UE | RE)) != (UE | RE) || !Pin(port, portName, rx, function, "RX")) { return; }
            if(Baud <= 0 || Math.Abs(Baud / baud - 1) > 0.04)
            {
                World.Diagnose("error", Name, Name + " receives at " + Math.Round(Baud) + " baud but the module sends at " + baud + ". Bytes arrive garbled.");
                value = (byte)((value << 3) ^ 0xA5);
                isr |= FE;
            }
            if((isr & RXNE) != 0) { isr |= ORE; }
            else { rdr = value; isr |= RXNE; }
            idleTimer.Start(20 / Math.Max(1, baud));
            Update();
        }

        public uint ReadDoubleWord(long offset)
        {
            if(!Clocked()) { return 0; }
            switch(offset)
            {
            case 0x00: return cr1;
            case 0x04: return cr2;
            case 0x08: return cr3;
            case 0x0C: return brr;
            case 0x10: return gtpr;
            case 0x14: return rtor;
            case 0x1C:
                var enabled = (cr1 & UE) != 0;
                return isr | (enabled && (cr1 & TE) != 0 ? 1u << 21 : 0) | (enabled && (cr1 & RE) != 0 ? 1u << 22 : 0);
            case 0x24:
                isr &= ~RXNE;
                Update();
                return rdr;
            default: return 0;
            }
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(!Clocked()) { return; }
            switch(offset)
            {
            case 0x00:
                if((value & ((1u << 12) | (1u << 28) | (1u << 10))) != 0)
                {
                    World.Diagnose("error", Name, "Only 8 data bits without parity are simulated.");
                }
                cr1 = value;
                break;
            case 0x04: cr2 = value; break;
            case 0x08:
                cr3 = value;
                if((value & 0xC0) != 0) { World.Diagnose("error", Name, "UART DMA is not simulated. Use polling or interrupts."); }
                break;
            case 0x0C: brr = value & 0xFFFF; break;
            case 0x10: gtpr = value; break;
            case 0x14: rtor = value; break;
            case 0x18: if((value & 8) != 0) { isr &= ~RXNE; } break;
            case 0x20: isr &= ~(value & (1u | 2 | 4 | 8 | 16 | 64)); break;
            case 0x28:
                if((cr1 & (UE | TE)) != (UE | TE)) { break; }
                isr &= ~TC;
                if(shifting) { pending = (byte)value; isr &= ~TXE; }
                else { StartShift((byte)value); }
                break;
            }
            Update();
        }

        private void StartShift(byte value)
        {
            current = value;
            shifting = true;
            var baud = Baud;
            shifter.Start(baud > 0 ? 10 / baud : 1);
        }

        private void Shifted()
        {
            shifting = false;
            if(Pin(port, portName, tx, function, "TX")) { Transmitted(current, Baud); }
            if(pending.HasValue)
            {
                var next = pending.Value;
                pending = null;
                isr |= TXE;
                StartShift(next);
            }
            else
            {
                isr |= TC;
            }
            Update();
        }

        private void Update()
        {
            var on = (cr1 & UE) != 0 && (
                ((cr1 & (1u << 7)) != 0 && (isr & TXE) != 0) ||
                ((cr1 & (1u << 6)) != 0 && (isr & TC) != 0) ||
                ((cr1 & (1u << 5)) != 0 && (isr & (RXNE | ORE)) != 0) ||
                ((cr1 & (1u << 4)) != 0 && (isr & IDLE) != 0) ||
                ((cr3 & 1) != 0 && (isr & (ORE | FE)) != 0));
            IRQ.Set(on);
        }

        private const uint UE = 1, RE = 4, TE = 8;
        private const uint FE = 2, ORE = 8, IDLE = 16, RXNE = 32, TC = 64, TXE = 128;
        private uint cr1, cr2, cr3, brr, gtpr, rtor, isr;
        private byte rdr, current;
        private byte? pending;
        private bool shifting;
        private readonly L4Gpio port;
        private readonly string portName;
        private readonly int tx, rx, function, clockShift;
        private readonly bool apb2;
        private readonly OneShot shifter, idleTimer;
    }

    public interface II2cDevice
    {
        string Label { get; }
        bool Responds(int address);
        void Start(bool read);
        bool WriteByte(byte value);
        byte ReadByte();
        void Stop();
    }

    // Byte-accurate master: START, address, ACK/NACK, data, repeated START and STOP take real bus time.
    public class L4I2c : L4Peripheral, IDoubleWordPeripheral, IKnownSize
    {
        public L4I2c(IMachine machine, World world, L4Rcc rcc, L4Gpio port) : base(world, rcc, "I2C1", 0x58, 21)
        {
            this.port = port;
            timer = new OneShot(machine, this, "I2C1 bus", () => { var s = next; next = null; if(s != null) { s(); } });
            Reset();
        }

        public GPIO EventInterrupt { get; } = new GPIO();
        public GPIO ErrorInterrupt { get; } = new GPIO();
        public List<II2cDevice> Devices { get; } = new List<II2cDevice>();

        public override void Reset()
        {
            cr1 = cr2 = oar1 = oar2 = timing = timeout = 0;
            Abort();
            Update();
        }

        public uint ReadDoubleWord(long offset)
        {
            if(!Clocked()) { return 0; }
            switch(offset)
            {
            case 0x00: return cr1;
            case 0x04: return cr2;
            case 0x08: return oar1;
            case 0x0C: return oar2;
            case 0x10: return timing;
            case 0x14: return timeout;
            case 0x18: return isr | (World.Get("i2c.fault") == 2 && (cr1 & 1) != 0 ? BUSY : 0);
            case 0x24:
                isr &= ~RXNE;
                var value = rxdr;
                if(resumeRead) { resumeRead = false; ReadNext(); }
                Update();
                return value;
            default: return 0;
            }
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(!Clocked()) { return; }
            switch(offset)
            {
            case 0x00:
                if((value & 0xC000) != 0) { World.Diagnose("error", Name, "I2C DMA is not simulated. Use polling or interrupts."); }
                cr1 = value;
                if((value & 1) == 0) { Abort(); }
                break;
            case 0x04:
                cr2 = value;
                if((cr1 & 1) == 0) { cr2 &= ~(START | STOP); break; }
                if((value & START) != 0) { Begin(); }
                else if((value & STOP) != 0 && next == null && active) { SendStop(); }
                else if((isr & TCR) != 0 && Count > 0) { isr &= ~TCR; remaining = Count; Continue(); }
                break;
            case 0x08: oar1 = value; break;
            case 0x0C: oar2 = value; break;
            case 0x10: timing = value; break;
            case 0x14: timeout = value; break;
            case 0x18: if((value & TXE) != 0) { isr |= TXE; } break;
            case 0x1C: isr &= ~(value & 0x3F38); break;
            case 0x28:
                if((isr & TXIS) == 0) { break; }
                isr &= ~(TXIS | TXE);
                var data = (byte)value;
                After(9, () => SendByte(data));
                break;
            }
            Update();
        }

        private int Count => (int)((cr2 >> 16) & 0xFF);

        private double BitTime
        {
            get
            {
                var clock = Rcc.KernelClock(12, Rcc.Pclk1);
                if(clock <= 0) { return 1; }
                var cycles = ((timing & 0xFF) + 1 + ((timing >> 8) & 0xFF) + 1) * ((timing >> 28) + 1) + 8;   // + synchronisation
                var frequency = clock / cycles;
                if(frequency > 440e3)
                {
                    World.Diagnose("warning", Name, "SCL runs at about " + Math.Round(frequency / 1000) + " kHz. The MPU6050 is specified up to 400 kHz.");
                }
                return cycles / clock;
            }
        }

        private void After(double bits, Action action)
        {
            next = action;
            timer.Start(bits * BitTime);
        }

        private void Begin()
        {
            var routed = Pin(port, "B", 8, 4, "SCL") & Pin(port, "B", 9, 4, "SDA");
            if(routed && !(port.OpenDrain(8) && port.OpenDrain(9)))
            {
                World.Diagnose("warning", Name, "SCL/SDA are configured push-pull. I2C pins must be open-drain (GPIO_MODE_AF_OD).");
            }
            if(!routed) { return; }                        // START stays pending
            if(World.Get("i2c.fault") == 2)
            {
                World.Bus("I2C1", "bus", "start", "SDA is held low, START never completes", false);
                return;
            }
            isr &= ~TC;
            active = true;
            isr |= BUSY;
            After(10, AddressSent);
        }

        private void AddressSent()
        {
            cr2 &= ~START;
            address = (int)((cr2 >> 1) & 0x7F);
            reading = (cr2 & RD) != 0;
            remaining = Count;
            log = "";
            if((cr2 & (1u << 11)) != 0) { World.Diagnose("error", Name, "10-bit I2C addresses are not simulated."); }
            if(World.Get("i2c.fault") == 3)
            {
                isr |= BERR;
                isr &= ~BUSY;
                active = false;
                World.Bus("I2C1", "bus", "error", "misplaced START/STOP during address 0x" + address.ToString("X2"), false);
                Update();
                return;
            }
            device = null;
            if(World.Get("i2c.fault") != 1)
            {
                foreach(var d in Devices)
                {
                    if(d.Responds(address)) { device = d; }
                }
            }
            if(device == null)
            {
                World.Bus("I2C1", "0x" + address.ToString("X2"), "nack", (reading ? "read" : "write") + " address 0x" + address.ToString("X2") + ": NACK", false);
                Nack();
                return;
            }
            device.Start(reading);
            Continue();
        }

        // After a NACK the master releases the bus with a STOP on its own.
        private void Nack()
        {
            isr |= NACKF;
            Update();
            SendStop();
        }

        private void Continue()
        {
            if(remaining == 0) { Finished(); return; }
            if(reading) { ReadNext(); }
            else { isr |= TXIS | TXE; Update(); }
        }

        private void SendByte(byte value)
        {
            log += " " + value.ToString("X2");
            if(!device.WriteByte(value)) { Nack(); return; }
            remaining--;
            Continue();
        }

        private void ReadNext()
        {
            if(remaining == 0) { Finished(); return; }
            After(9, () =>
            {
                rxdr = device.ReadByte();
                log += " " + rxdr.ToString("X2");
                remaining--;
                isr |= RXNE;
                resumeRead = true;                         // SCL is stretched until RXDR is read
                Update();
            });
        }

        private void Finished()
        {
            if((cr2 & RELOAD) != 0) { isr |= TCR; Update(); return; }
            World.Bus("I2C1", device.Label, reading ? "read" : "write", "0x" + address.ToString("X2") + (reading ? " R" : " W") + log, true);
            log = "";
            if((cr2 & AUTOEND) != 0) { SendStop(); }
            else { isr |= TC; Update(); }
        }

        private void SendStop()
        {
            isr &= ~(TC | TCR | TXIS);
            After(1, () =>
            {
                cr2 &= ~STOP;
                isr |= STOPF;
                isr &= ~BUSY;
                active = false;
                if(device != null) { device.Stop(); device = null; }
                Update();
            });
        }

        private void Abort()
        {
            timer.Stop();
            next = null;
            isr = TXE;
            active = false;
            resumeRead = false;
            if(device != null) { device.Stop(); device = null; }
        }

        private void Update()
        {
            EventInterrupt.Set(
                ((cr1 & 2) != 0 && (isr & TXIS) != 0) || ((cr1 & 4) != 0 && (isr & RXNE) != 0) ||
                ((cr1 & 0x10) != 0 && (isr & NACKF) != 0) || ((cr1 & 0x20) != 0 && (isr & STOPF) != 0) ||
                ((cr1 & 0x40) != 0 && (isr & (TC | TCR)) != 0));
            ErrorInterrupt.Set((cr1 & 0x80) != 0 && (isr & BERR) != 0);
        }

        private const uint TXE = 1, TXIS = 2, RXNE = 4, NACKF = 16, STOPF = 32, TC = 64, TCR = 128, BERR = 256, BUSY = 1 << 15;
        private const uint RD = 1 << 10, START = 1 << 13, STOP = 1 << 14, RELOAD = 1 << 24, AUTOEND = 1 << 25;
        private uint cr1, cr2, oar1, oar2, timing, timeout, isr;
        private byte rxdr;
        private int address, remaining;
        private bool reading, active, resumeRead;
        private string log = "";
        private II2cDevice device;
        private Action next;
        private readonly L4Gpio port;
        private readonly OneShot timer;
    }

    public interface ISpiDevice
    {
        byte Exchange(byte value, double clock);
    }

    // SPI master with the L4's 32-bit FIFOs. A frame completes as soon as it is written;
    // the time the wires would take is not modelled.
    public class L4Spi : L4Peripheral, IDoubleWordPeripheral, IWordPeripheral, IBytePeripheral, IKnownSize
    {
        public L4Spi(World world, L4Rcc rcc, L4Gpio port) : base(world, rcc, "SPI2", 0x58, 14)
        {
            this.port = port;
            Reset();
        }

        public GPIO IRQ { get; } = new GPIO();
        public ISpiDevice Device;

        public override void Reset()
        {
            cr1 = 0;
            cr2 = 0x700;
            crcpr = 7;
            overrun = false;
            rx.Clear();
            IRQ.Unset();
        }

        private uint Status()
        {
            var threshold = (cr2 & (1u << 12)) != 0 ? 1 : 2;
            var level = rx.Count >= 4 ? 3u : rx.Count >= 2 ? 2u : (uint)rx.Count;
            return 2u | (rx.Count >= threshold ? 1u : 0) | (overrun ? 1u << 6 : 0) | (level << 9);
        }

        public uint ReadDoubleWord(long offset)
        {
            if(offset == 0xC) { return ReadWord(offset); }
            if(!Clocked()) { return 0; }
            switch(offset)
            {
            case 0x00: return cr1;
            case 0x04: return cr2;
            case 0x08:
                var s = Status();
                if(clearing) { overrun = false; clearing = false; }     // OVR clears by reading DR, then SR
                return s;
            case 0x10: return crcpr;
            default: return 0;
            }
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(offset == 0xC) { WriteWord(offset, (ushort)value); return; }
            if(!Clocked()) { return; }
            switch(offset)
            {
            case 0x00:
                cr1 = value;
                if((value & ((1u << 15) | (1u << 13) | (1u << 10))) != 0) { World.Diagnose("error", Name, "Only full-duplex SPI without hardware CRC is simulated."); }
                if((value & (1u << 6)) != 0 && (value & 4) == 0) { World.Diagnose("error", Name, "SPI slave mode is not simulated."); }
                break;
            case 0x04:
                cr2 = (value & 0xF00) < 0x300 ? (value & ~0xF00u) | 0x700 : value;
                if((value & 3) != 0) { World.Diagnose("error", Name, "SPI DMA is not simulated. Use polling or interrupts."); }
                if((cr2 & 0xF00) != 0x700) { World.Diagnose("error", Name, "Only 8-bit SPI frames are simulated."); }
                break;
            case 0x10: crcpr = value; break;
            }
            Update();
        }

        public byte ReadByte(long offset)
        {
            if(offset != 0xC) { return (byte)(ReadDoubleWord(offset & ~3) >> (int)(8 * (offset & 3))); }
            if(!Clocked()) { return 0; }
            clearing = true;
            var value = rx.Count > 0 ? rx.Dequeue() : (byte)0;
            Update();
            return value;
        }

        public void WriteByte(long offset, byte value)
        {
            if(offset != 0xC) { return; }
            if(!Clocked() || (cr1 & (1u << 6)) == 0) { return; }
            var clock = Rcc.Pclk1 / (2 << (int)((cr1 >> 3) & 7));
            var routed = Pin(port, "B", 13, 5, "SCK") & Pin(port, "B", 15, 5, "MOSI") & Pin(port, "B", 14, 5, "MISO");
            byte answer = 0xFF;
            if(routed && Device != null)
            {
                var mode = cr1 & 3;
                if(mode == 1 || mode == 2)
                {
                    World.Diagnose("error", Name, "The SD card needs SPI mode 0 or 3 (CPOL = CPHA). It cannot understand the current mode.");
                }
                else
                {
                    answer = Device.Exchange(value, clock);
                }
            }
            if(rx.Count >= 4) { overrun = true; }
            else { rx.Enqueue(answer); }
            Update();
        }

        public ushort ReadWord(long offset)
        {
            if(offset != 0xC) { return (ushort)(ReadDoubleWord(offset & ~3) >> (int)(8 * (offset & 2))); }
            var low = ReadByte(offset);
            return (ushort)(rx.Count > 0 ? low | (ReadByte(offset) << 8) : low);
        }

        public void WriteWord(long offset, ushort value)
        {
            if(offset != 0xC) { WriteDoubleWord(offset & ~3, value); return; }
            WriteByte(offset, (byte)value);                // data packing: two frames per 16-bit write
            WriteByte(offset, (byte)(value >> 8));
        }

        private void Update()
        {
            var s = Status();
            IRQ.Set((cr1 & (1u << 6)) != 0 && (((cr2 & (1u << 7)) != 0) || ((cr2 & (1u << 6)) != 0 && (s & 1) != 0) || ((cr2 & (1u << 5)) != 0 && overrun)));
        }

        private uint cr1, cr2, crcpr;
        private bool overrun, clearing;
        private readonly Queue<byte> rx = new Queue<byte>();
        private readonly L4Gpio port;
    }

    // Up-counting general-purpose timer with update interrupt and PWM outputs.
    public class L4Timer : L4Peripheral, IDoubleWordPeripheral, IWordPeripheral, IKnownSize
    {
        public L4Timer(IMachine machine, World world, L4Rcc rcc, string name, int bit, bool wide = false) : base(world, rcc, name, 0x58, bit)
        {
            mask = wide ? 0xFFFFFFFF : 0xFFFF;
            counter = new LimitTimer(machine.ClockSource, 1000000, this, name, limit: mask, direction: Direction.Ascending, enabled: false, eventEnabled: true);
            counter.LimitReached += Overflow;
            rcc.Changed += Retime;
            Reset();
        }

        public GPIO IRQ { get; } = new GPIO();

        // Called at the start of each PWM period of a channel: channel, period, high time (seconds).
        public Action<int, double, double> Pulse = (c, period, high) => { };

        public override void Reset()
        {
            Array.Clear(r, 0, r.Length);
            r[ARR] = mask;
            arr = mask;
            psc = 0;
            Array.Clear(ccr, 0, 4);
            counter.Enabled = false;
            counter.Value = 0;
            Retime();
            IRQ.Unset();
        }

        public uint ReadDoubleWord(long offset)
        {
            if(!Clocked() || offset > 0x50) { return 0; }
            if(offset == 0x24) { return (uint)Math.Min(counter.Value, arr); }
            return r[offset >> 2];
        }

        public ushort ReadWord(long offset) => (ushort)(ReadDoubleWord(offset & ~3) >> (int)(8 * (offset & 2)));
        public void WriteWord(long offset, ushort value) { WriteDoubleWord(offset & ~3, value); }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(!Clocked() || offset > 0x50) { return; }
            var i = (int)(offset >> 2);
            switch(i)
            {
            case SR: r[SR] &= value; UpdateIrq(); return;       // write 0 to clear
            case EGR:
                if((value & 1) != 0) { Latch(); counter.Value = 0; if((r[CR1] & 4) == 0) { r[SR] |= 1; } UpdateIrq(); }
                return;
            case 9: counter.Value = value & mask; return;
            }
            r[i] = value;
            if(i == ARR) { r[ARR] = value & mask; if((r[CR1] & 0x80) == 0) { arr = r[ARR]; Retime(); } }
            if(i >= CCR1 && i < CCR1 + 4 && !Preloaded(i - CCR1)) { ccr[i - CCR1] = value & mask; }
            if(i == 0)
            {
                if((value & 0x70) != 0) { World.Diagnose("error", Name, "Only up-counting timers are simulated."); }
                counter.Enabled = (value & 1) != 0;
                Retime();
            }
            if(i == 3 && (value & ~1u) != 0) { World.Diagnose("error", Name, "Only the timer update interrupt is simulated, not capture/compare interrupts or DMA."); }
            if((i == 6 && ((value & 0x303) != 0)) || (i == 7 && ((value & 0x303) != 0))) { World.Diagnose("error", Name, "Timer input capture is not simulated."); }
            if(i == 2 && (value & 0x10007) != 0) { World.Diagnose("error", Name, "Timer slave modes are not simulated."); }
            UpdateIrq();
        }

        private bool Preloaded(int channel) => ((r[channel < 2 ? 6 : 7] >> (channel % 2 == 0 ? 3 : 11)) & 1) != 0;

        private double Period => (psc + 1.0) * (arr + 1.0) / Rcc.TimerClock1;

        private void Latch()
        {
            psc = r[10] & 0xFFFF;
            arr = r[ARR];
            for(var i = 0; i < 4; i++) { ccr[i] = r[CCR1 + i] & mask; }
            Retime();
        }

        private void Retime()
        {
            var frequency = (ulong)Math.Max(1, Math.Round(Rcc.TimerClock1 / (psc + 1.0)));
            if(counter.Frequency != frequency) { counter.Frequency = frequency; }
            var limit = Math.Max(1, (ulong)arr + 1);
            if(counter.Limit != limit) { counter.Limit = limit; }
        }

        private void Overflow()
        {
            if((r[CR1] & 2) == 0) { Latch(); r[SR] |= 1; }
            for(var c = 0; c < 4; c++)
            {
                if(((r[8] >> (4 * c)) & 1) == 0) { continue; }
                var ccmr = r[c < 2 ? 6 : 7] >> (c % 2 == 0 ? 4 : 12);
                var mode = (ccmr & 7) | ((r[c < 2 ? 6 : 7] >> (c % 2 == 0 ? 16 : 24)) & 1) << 3;
                if(mode != 6 && mode != 7) { continue; }
                var active = Math.Min(ccr[c], arr + 1.0) / (arr + 1.0);
                if(mode == 7) { active = 1 - active; }
                if(((r[8] >> (4 * c + 1)) & 1) != 0) { active = 1 - active; }
                Pulse(c + 1, Period, Period * active);
            }
            if((r[CR1] & 8) != 0) { r[CR1] &= ~1u; counter.Enabled = false; }
            UpdateIrq();
        }

        private void UpdateIrq() { IRQ.Set((r[3] & 1) != 0 && (r[SR] & 1) != 0); }

        private const int CR1 = 0, SR = 4, EGR = 5, ARR = 11, CCR1 = 13;
        private readonly uint[] r = new uint[21];
        private readonly uint[] ccr = new uint[4];
        private readonly uint mask;
        private uint psc, arr;
        private readonly LimitTimer counter;
    }
}
