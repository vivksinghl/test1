// STM32L476 register models: RCC, PWR, FLASH, GPIO and guards for everything
// that is not simulated. Register layouts follow RM0351.
using System;
using System.Collections.Generic;

using Antmicro.Renode.Core;
using Antmicro.Renode.Peripherals;
using Antmicro.Renode.Peripherals.Bus;
using Antmicro.Renode.Peripherals.IRQControllers;

namespace Antmicro.Renode.Peripherals.FlightLab
{
    // Clock tree, clock gates and peripheral resets.
    public class L4Rcc : IDoubleWordPeripheral, IKnownSize
    {
        public L4Rcc(World world, NVIC nvic)
        {
            this.world = world;
            this.nvic = nvic;
            world.ClockState = () => "{\"sysclk\":" + World.F(Sysclk) + ",\"hclk\":" + World.F(Hclk) + ",\"pclk1\":" + World.F(Pclk1) + ",\"pclk2\":" + World.F(Pclk2) + "}";
            Reset();
        }

        public long Size => 0x400;

        public void Reset()
        {
            Array.Clear(r, 0, r.Length);
            r[CR >> 2] = 0x63;            // MSI on and ready, 4 MHz
            r[0x04 >> 2] = 0x10000000;    // ICSCR
            r[PLLCFGR >> 2] = 0x1000;
            r[CSR >> 2] = 0x0C000600;
            Update();
        }

        public uint ReadDoubleWord(long offset)
        {
            return offset < 0xA0 ? r[offset >> 2] : 0;
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(offset >= 0xA0) { return; }
            switch(offset)
            {
            case CR:
                value &= ~((1u << 1) | (1u << 10) | (1u << 17) | (1u << 25) | (1u << 27) | (1u << 29));
                if((value & 1) != 0) { value |= 1u << 1; }
                if((value & (1u << 8)) != 0) { value |= 1u << 10; }
                if((value & (1u << 16)) != 0)
                {
                    world.Diagnose("warning", "RCC", "Firmware enabled HSE, but this Nucleo has no HSE crystal fitted by default. HSERDY stays 0, as on the board.");
                }
                if((value & (1u << 24)) != 0) { value |= 1u << 25; }
                if((value & (1u << 26)) != 0) { value |= 1u << 27; }
                if((value & (1u << 28)) != 0) { value |= 1u << 29; }
                break;
            case CFGR:
                value = (value & ~0xCu) | ((value & 3) << 2);      // switch takes effect at once
                break;
            case BDCR:
                value = (value & ~2u) | ((value & 1) << 1);        // LSE crystal is fitted
                break;
            case CSR:
                value = (value & ~2u) | ((value & 1) << 1);
                if((value & (1u << 23)) != 0) { value &= 0x00FFFFFF; }
                break;
            }
            r[offset >> 2] = value;
            if(offset == 0x28 || offset == 0x2C || offset == 0x38 || offset == 0x3C || offset == 0x40)
            {
                foreach(var p in resettable)
                {
                    if(p.Item1 == offset && (value & (1u << p.Item2)) != 0) { p.Item3(); }
                }
            }
            Update();
        }

        public void AttachReset(long register, int bit, Action reset) { resettable.Add(Tuple.Create(register, bit, reset)); }

        public bool Gate(long register, int bit) => (r[register >> 2] & (1u << bit)) != 0;

        // Two-bit selector in CCIPR: PCLK, SYSCLK, HSI16, LSE.
        public double KernelClock(int shift, double pclk)
        {
            switch((r[CCIPR >> 2] >> shift) & 3)
            {
            case 0: return pclk;
            case 1: return Sysclk;
            case 2: return (r[CR >> 2] & (1u << 10)) != 0 ? 16e6 : 0;
            default: return (r[BDCR >> 2] & 2) != 0 ? 32768 : 0;
            }
        }

        public double Sysclk { get; private set; }
        public double Hclk { get; private set; }
        public double Pclk1 { get; private set; }
        public double Pclk2 { get; private set; }
        public double TimerClock1 { get; private set; }
        public Action Changed = () => { };

        private void Update()
        {
            var cr = r[CR >> 2];
            var cfgr = r[CFGR >> 2];
            double[] msi = { 100e3, 200e3, 400e3, 800e3, 1e6, 2e6, 4e6, 8e6, 16e6, 24e6, 32e6, 48e6 };
            var range = (cr & 8) != 0 ? (cr >> 4) & 0xF : (r[CSR >> 2] >> 8) & 0xF;
            var msiClock = range < 12 ? msi[range] : 4e6;
            double clock;
            switch(cfgr & 3)
            {
            case 0: clock = msiClock; break;
            case 1: clock = 16e6; break;
            case 2: clock = 0; break;
            default:
                var pll = r[PLLCFGR >> 2];
                var source = (pll & 3) == 1 ? msiClock : (pll & 3) == 2 ? 16e6 : 0;
                var n = (pll >> 8) & 0x7F;
                var m = ((pll >> 4) & 7) + 1;
                var vco = source / m * n;
                clock = (pll & (1u << 24)) != 0 && (cr & (1u << 24)) != 0 ? vco / (2 * (((pll >> 25) & 3) + 1)) : 0;
                if(clock > 0 && (source / m < 4e6 || source / m > 16e6 || vco < 64e6 || vco > 344e6))
                {
                    world.Diagnose("warning", "RCC", "PLL is outside its limits (input 4-16 MHz, VCO 64-344 MHz). Real hardware may not lock.");
                }
                break;
            }
            if(clock <= 0)
            {
                world.Diagnose("error", "RCC", "SYSCLK switched to a source that is not running. The real MCU would stop here.");
                clock = msiClock;
            }
            if(clock > 80e6)
            {
                world.Diagnose("error", "RCC", "SYSCLK is " + clock / 1e6 + " MHz. The STM32L476 is limited to 80 MHz.");
            }
            Sysclk = clock;
            int[] ahb = { 1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 8, 16, 64, 128, 256, 512 };
            int[] apb = { 1, 1, 1, 1, 2, 4, 8, 16 };
            Hclk = Sysclk / ahb[(cfgr >> 4) & 0xF];
            var d1 = apb[(cfgr >> 8) & 7];
            Pclk1 = Hclk / d1;
            Pclk2 = Hclk / apb[(cfgr >> 11) & 7];
            TimerClock1 = d1 == 1 ? Pclk1 : 2 * Pclk1;
            if(nvic.Frequency != (ulong)Hclk) { nvic.Frequency = (ulong)Hclk; }
            Changed();
        }

        private const int CR = 0, CFGR = 8, PLLCFGR = 0xC, CCIPR = 0x88, BDCR = 0x90, CSR = 0x94;
        private readonly uint[] r = new uint[40];
        private readonly World world;
        private readonly NVIC nvic;
        private readonly List<Tuple<long, int, Action>> resettable = new List<Tuple<long, int, Action>>();
    }

    // PWR and FLASH: enough for clock setup. Flash programming is not simulated.
    public class L4Pwr : IDoubleWordPeripheral, IKnownSize
    {
        public L4Pwr(World world, L4Rcc rcc) { this.world = world; this.rcc = rcc; Reset(); }
        public long Size => 0x400;
        public void Reset() { Array.Clear(r, 0, r.Length); r[0] = 0x200; }
        public uint ReadDoubleWord(long offset) => offset < 0x60 ? r[offset >> 2] : 0;
        public void WriteDoubleWord(long offset, uint value)
        {
            if(!rcc.Gate(0x58, 28))
            {
                world.Diagnose("error", "PWR", "Firmware wrote PWR while its clock is off (RCC_APB1ENR1.PWREN). The write was ignored, as on the chip.");
                return;
            }
            if(offset < 0x60 && offset != 0x10 && offset != 0x14) { r[offset >> 2] = value; }
        }
        private readonly uint[] r = new uint[24];
        private readonly World world;
        private readonly L4Rcc rcc;
    }

    public class L4Flash : IDoubleWordPeripheral, IKnownSize
    {
        public L4Flash(World world, L4Rcc rcc)
        {
            this.world = world;
            this.rcc = rcc;
            rcc.Changed += Check;
            Reset();
        }
        public long Size => 0x400;
        public void Reset() { acr = 0x600; }
        public uint ReadDoubleWord(long offset)
        {
            if(offset == 0) { return acr; }
            if(offset == 0x14) { return 0xC0000000; }      // CR: locked
            if(offset == 0x20) { return 0xFFEFF8AA; }      // OPTR: factory value
            return 0;
        }
        public void WriteDoubleWord(long offset, uint value)
        {
            if(offset == 0) { acr = value; Check(); return; }
            if(offset == 0x10) { return; }                 // clearing status flags
            world.Diagnose("error", "FLASH", "Flash programming and option bytes are not simulated. The write was ignored.");
        }
        private void Check()
        {
            var needed = Math.Ceiling(rcc.Hclk / 16e6) - 1;
            if((acr & 7) < needed)
            {
                world.Diagnose("error", "FLASH", "Flash latency is " + (acr & 7) + " wait states but " + rcc.Hclk / 1e6 + " MHz needs " + needed + ". Real hardware would crash.");
            }
        }
        private uint acr = 0x600;
        private readonly World world;
        private readonly L4Rcc rcc;
    }

    public class L4Gpio : IDoubleWordPeripheral, IWordPeripheral, IBytePeripheral, IKnownSize
    {
        public L4Gpio(World world, L4Rcc rcc, string name, int gate, uint modeReset, uint pullReset = 0)
        {
            this.world = world;
            this.rcc = rcc;
            this.name = name;
            this.gate = gate;
            this.modeReset = modeReset;
            this.pullReset = pullReset;
            rcc.AttachReset(0x2C, gate, Reset);
            Reset();
        }

        public long Size => 0x400;

        public void Reset()
        {
            mode = modeReset; pull = pullReset; type = speed = afLow = afHigh = 0;
            Output = 0;
            Changed();
        }

        // Pin level seen by a module connected to it.
        public bool Drives(int pin) => ((mode >> (2 * pin)) & 3) == 1;
        public bool Level(int pin) => Drives(pin) ? (Output & (1 << pin)) != 0 : PulledUp(pin);
        public bool PulledUp(int pin) => ((pull >> (2 * pin)) & 3) == 1;
        public bool OpenDrain(int pin) => (type & (1u << pin)) != 0;

        public bool Routed(int pin, int function)
        {
            var af = pin < 8 ? afLow >> (4 * pin) : afHigh >> (4 * (pin - 8));
            return ((mode >> (2 * pin)) & 3) == 2 && (af & 0xF) == function;
        }

        public uint Output { get; private set; }
        public Action Changed = () => { };
        public Func<int, bool?> External = _ => null;      // level driven from outside, if any

        public uint ReadDoubleWord(long offset)
        {
            if(!Clocked()) { return 0; }
            switch(offset)
            {
            case 0x00: return mode;
            case 0x04: return type;
            case 0x08: return speed;
            case 0x0C: return pull;
            case 0x10:
                uint input = 0;
                for(var i = 0; i < 16; i++)
                {
                    if(((mode >> (2 * i)) & 3) == 3) { continue; }        // analog reads 0
                    if(Drives(i) ? Level(i) : (External(i) ?? PulledUp(i))) { input |= 1u << i; }
                }
                return input;
            case 0x14: return Output;
            case 0x20: return afLow;
            case 0x24: return afHigh;
            default: return 0;
            }
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            if(!Clocked()) { return; }
            switch(offset)
            {
            case 0x00: mode = value; break;
            case 0x04: type = value & 0xFFFF; break;
            case 0x08: speed = value; break;
            case 0x0C: pull = value; break;
            case 0x14: Output = value & 0xFFFF; break;
            case 0x18: Output = (Output & ~(value >> 16)) | (value & 0xFFFF); break;
            case 0x20: afLow = value; break;
            case 0x24: afHigh = value; break;
            case 0x28: Output &= ~(value & 0xFFFF); break;
            default: return;
            }
            Changed();
        }

        public ushort ReadWord(long offset) => (ushort)(ReadDoubleWord(offset & ~3) >> (int)(8 * (offset & 2)));
        public byte ReadByte(long offset) => (byte)(ReadDoubleWord(offset & ~3) >> (int)(8 * (offset & 3)));
        public void WriteWord(long offset, ushort value)
        {
            var aligned = offset & ~3;
            var shift = (int)(8 * (offset & 2));
            // BSRR and BRR are write-only: the untouched half must be written as zero.
            var old = aligned == 0x18 || aligned == 0x28 ? 0 : ReadDoubleWord(aligned) & ~(0xFFFFu << shift);
            WriteDoubleWord(aligned, old | ((uint)value << shift));
        }
        public void WriteByte(long offset, byte value)
        {
            var aligned = offset & ~3;
            var shift = (int)(8 * (offset & 3));
            var old = aligned == 0x18 || aligned == 0x28 ? 0 : ReadDoubleWord(aligned) & ~(0xFFu << shift);
            WriteDoubleWord(aligned, old | ((uint)value << shift));
        }

        private bool Clocked()
        {
            if(rcc.Gate(0x4C, gate)) { return true; }
            world.Diagnose("error", name, "Firmware accessed " + name + " before enabling its clock (__HAL_RCC_" + name + "_CLK_ENABLE). The access was ignored, as on the chip.");
            return false;
        }

        private uint mode, type, speed, pull, afLow, afHigh;
        private readonly int gate;
        private readonly uint modeReset, pullReset;
        private readonly string name;
        private readonly World world;
        private readonly L4Rcc rcc;
    }

    // Stands in for a peripheral that is not simulated, and says so instead of failing silently.
    public class Unsupported : IDoubleWordPeripheral, IWordPeripheral, IBytePeripheral, IKnownSize
    {
        public Unsupported(World world, string name, long size = 0x400) { this.world = world; this.name = name; Size = size; }
        public long Size { get; }
        public void Reset() { }
        public uint ReadDoubleWord(long offset) { Report("read", offset); return 0; }
        public ushort ReadWord(long offset) { Report("read", offset); return 0; }
        public byte ReadByte(long offset) { Report("read", offset); return 0; }
        public void WriteDoubleWord(long offset, uint value) { Report("wrote", offset); }
        public void WriteWord(long offset, ushort value) { Report("wrote", offset); }
        public void WriteByte(long offset, byte value) { Report("wrote", offset); }
        private void Report(string verb, long offset)
        {
            world.Diagnose("error", name, name + " is not simulated. Firmware " + verb + " register offset 0x" + offset.ToString("X2") + "; reads return 0 and writes are dropped.");
        }
        private readonly World world;
        private readonly string name;
    }

    // Board wiring of the Nucleo itself: LD2 on PA5 and the blue button on PC13.
    public class NucleoBoard : IPeripheral
    {
        public NucleoBoard(World world, L4Gpio portA, L4Gpio portC)
        {
            world.Led = () => portA.Drives(5) && portA.Level(5);
            portC.External = pin => pin == 13 ? !world.On("board.button") : (bool?)null;   // pressed = low
        }
        public void Reset() { }
    }
}
