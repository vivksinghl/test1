# Flight Computer Lab

Write C++ for a NUCLEO-L476RG flight computer, press Build & Run, and watch it fly a virtual bench. The bench holds an MPU6050, a BMP280, an ATGM336H GPS, a microSD card and an SG90 servo. An emulated STM32L476 runs the same ELF file you would flash onto the board. The firmware contains no simulation code.

![The lab in the browser](docs/images/lab.png)

## Start

You need macOS on Apple Silicon or Linux on x86-64, and [Node.js](https://nodejs.org) 20.19 or newer.

```
./start.sh
```

The first start downloads about 450 MB of tools into `.tools/` (1.5 GB unpacked), checks their SHA-256 sums, and opens http://localhost:4760. Nothing is installed elsewhere on your computer. Later starts take a few seconds.

If the port is taken, use `PORT=4800 ./start.sh`. Press Ctrl+C in the terminal to quit.

## Five-minute demo

The strip at the top of the page walks through this.

1. The supplied firmware is already running. Press **Tilt 25°**. The servo goes to 65° and its pointer stays level.
2. Set the altitude to 50 m and open **Telemetry**. The firmware works out the altitude from the pressure.
3. Under **Hardware**, choose the MPU6050 and set the AD0 strap to High. The firmware prints `[FAULT] MPU6050 stopped responding at 0x68`. Set it back to Low and the firmware recovers.
4. In `include/app_config.h`, change `SERVO_GAIN` to `2.0f` and press **Build & Run**. The same tilt now sends the servo to 40°.
5. Open **SD files** to read the flight log that the firmware wrote.

## Using it

| To do this | Use |
|---|---|
| Restart only the firmware | Reset, Reset board |
| Start again from 0 s | Reset, Power cycle |
| Undo every setting and fault | Reset, Default settings |
| Run the supplied build again, keeping your code | Reset, Known-good firmware |
| Get the original source back, keeping a backup of yours | Reset, Starter code |
| Repeat a run | Save this run, under Scenarios |
| Put your code on the board | Deploy. See below |

### From simulator to board

1. Connect the NUCLEO by its ST-LINK USB port. Follow [the wiring checklist](docs/WIRING.md) the first time.
2. Press **Deploy**. It checks that your latest code was built and has run here, and lists how the jumpers must be set.
3. Press **Deploy** in the dialog. The board gets the same file that ran in the simulator, byte for byte, so nothing in your code needs converting.
4. The board starts and prints its build ID over USB. The app compares it with the simulator's and shows which real parts answered.

macOS may ask whether Terminal may use files on a removable volume. Allow it. If your board does not appear, use Export, BIN and copy the file onto the NUCLEO drive yourself.

In the value table, **Bench** is what is physically true and **Firmware** is what your code measured and printed.

Your project, settings, scenarios and SD card live in `workspace/`, which Git ignores.

## Commands

| Command | Does |
|---|---|
| `npm test` | Every test |
| `npm run test:unit`, `test:engine`, `test:server`, `test:browser` | One suite. The browser suite needs `npx playwright install chromium` once |
| `npm run report` | Every test, then rewrites `docs/TEST_REPORT.md` |
| `npm run firmware` | Rebuilds `prebuilt/` after you change `firmware/` |

## Documents

- [Status](STATUS.md): what works, what is untested, what to do next
- [Wiring and first power-up of the real board](docs/WIRING.md)
- [Limitations](docs/LIMITATIONS.md): read this before trusting a result
- [Architecture](docs/ARCHITECTURE.md)
- [Test report](docs/TEST_REPORT.md)
- [Dependencies and licences](docs/DEPENDENCIES.md)
- [Doing this for another set of parts](docs/REUSE.md)
