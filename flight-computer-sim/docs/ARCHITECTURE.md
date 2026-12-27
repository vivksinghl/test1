# Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Editor, 3D bench,<br/>inspector, console"]
  end
  subgraph Server["Node server, localhost only"]
    Lab["Lab: owns all state"]
    Builder["Builder: CMake, Ninja, GCC"]
    LSP["clangd bridge"]
  end
  subgraph Renode["Renode process"]
    CPU["Cortex-M4F running the ELF"]
    Periph["STM32L476 peripherals"]
    Parts["Sensors, SD, servo, console"]
    World["World: pose, air, time"]
  end
  UI -- "HTTP: commands" --> Lab
  Lab -- "WebSocket: state, UART, bus" --> UI
  UI -- "WebSocket" --> LSP
  Lab --> Builder
  Builder -- ELF --> Lab
  Lab -- "TCP: JSON lines" --> World
  CPU <--> Periph
  Periph <-- "I2C, SPI, UART, PWM" --> Parts
  World <--> Parts
```

## Rules

- **The firmware does not know it is simulated.** It talks to registers. A test checks that its source mentions no simulator.
- **The emulator is the only source of truth.** The browser draws the pose, shaft angle and UART text it receives. It computes no sensor values.
- **One clock.** Physics, sensors and the processor all advance in simulated time, so a seeded run repeats exactly.
- **Failure is visible.** A failed build leaves nothing running. An unsupported peripheral prints a message.

## From C++ to servo

1. Build & Run saves the files and starts CMake and GCC with fixed arguments and no shell.
2. If the build fails, the emulator stays stopped and the editor opens the first error.
3. If it succeeds, the ELF is copied to a folder named after its SHA-256 and loaded, and the bench is power-cycled.
4. Firmware reads raw counts over I2C. The BMP280 model turns true pressure into raw counts, and the firmware turns them back with Bosch's formulas.
5. Firmware writes a timer compare register. The timer model reports the pulse width, and the servo model turns its shaft towards the matching angle.
6. The browser draws that shaft angle.

## From simulator to board

`server/deploy.js` copies the BIN to the ST-LINK's USB drive and listens on its serial port. It accepts only a drive that identifies itself as an L476RG. It reports success only when the board prints the build ID of the file it sent.

## Files

| Path | Holds |
|---|---|
| `firmware/` | Starter project: drivers, `main.cpp`, linker script, `hardware.yaml` |
| `engine/models/00_World.cs` | Time, motion, atmosphere, link to the server |
| `engine/models/10_McuCore.cs`, `20_McuSerial.cs` | STM32L476 peripherals |
| `engine/models/30_Devices.cs` | The parts on the bench |
| `engine/nucleo-l476rg.repl` | Memory map and connections |
| `server/` | API, builds, emulator control, FAT32 reader, settings |
| `web/src/` | Browser app |
| `prebuilt/` | Known-good ELF. A test checks that it matches `firmware/` |
| `workspace/` | Your copy of the project, settings, scenarios and SD card |

## Why Renode

QEMU 8.2 has no STM32L476 board, and Unicorn emulates only the processor. Renode 1.16.1 supplies the Cortex-M4F, interrupt controller and simulated time, and runs C# device models. It has no STM32L476 platform and its I2C model does not report refused addresses, so this project adds its own peripheral models.

## Axes

X right (east), Y forward (north), Z up. Pitch is positive nose up, roll is positive right side down, yaw is positive counter-clockwise from above. Rotation is yaw, then pitch, then roll. The servo angle is `90 - SERVO_GAIN * pitch`, limited to 10° to 170°.
