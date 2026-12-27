# Test report

Written by `npm run report` on 2026-12-27, on Linux x64 with Node v22.24.0, on top of commit de2b2d2.

**16 of 16 requirements pass** (100%). Failed, blocked and unrun requirements count against the total. This measures the simulator against datasheets, published tables and itself. No physical board was involved.

## Requirements

| ID | Requirement | Expected | Actual | Status | Command |
|---|---|---|---|---|---|
| T01 | Compiled ELF boots | Unique UART marker carrying the ELF's own build ID | 1 of 1 checks passed | pass | `npm run test:engine` |
| T02 | BMP280 values reach compiled code | Bosch datasheet example gives 25.08 °C and 100653.27 Pa; pressure follows the 1976 standard atmosphere table to 6 Pa | 2 of 2 checks passed | pass | `npm run test:engine` |
| T03 | IMU gravity, tilt and gyro | Gravity moves between axes; integrated rate equals the angle turned; rate returns to zero | 3 of 3 checks passed | pass | `npm run test:engine` |
| T04 | Address strap matters | Old address NACKs; firmware rebuilt for the new address finds the sensor | 4 of 4 checks passed | pass | `npm run test:engine`, `npm run test:server` |
| T05 | GPS fix and loss | Valid checksums and coordinates; loss, recovery, silence and wrong baud rate all visible in firmware | 4 of 4 checks passed | pass | `npm run test:engine` |
| T06 | SD write, read back, export | Known CSV matches byte for byte; log rows equal the UART rows | 2 of 2 checks passed | pass | `npm run test:engine` |
| T07 | Servo follows measured PWM | Angle follows pulse width at limited speed, within end stops | 2 of 2 checks passed | pass | `npm run test:engine` |
| T08 | Camera is independent of physics | Orbiting changes no pose, sensor or servo value | 1 of 1 checks passed | pass | `npm run test:browser` |
| T09 | Editing C++ changes behaviour | New ELF hash and a different servo response | 2 of 2 checks passed | pass | `npm run test:server`, `npm run test:browser` |
| T10 | Syntax error blocks launch | Nothing runs; the message leads to the source line | 2 of 2 checks passed | pass | `npm run test:server`, `npm run test:browser` |
| T11 | Pause, stop and resets | Pause freezes time; each reset touches only what it says | 4 of 4 checks passed | pass | `npm run test:engine`, `npm run test:server` |
| T12 | Disconnected parts are visible | Firmware reports the failure and recovers | 3 of 3 checks passed | pass | `npm run test:engine` |
| T13 | Seeded run repeats | Identical UART and SD output for the same seed | 1 of 1 checks passed | pass | `npm run test:engine` |
| T14 | Project and settings persist | Same files, settings and ELF after a restart | 1 of 1 checks passed | pass | `npm run test:server` |
| T15 | Scenario save and replay | Same settings and same telemetry on two replays | 1 of 1 checks passed | pass | `npm run test:server` |
| T16 | Deploy to the board | A stand-in board receives the simulated file byte for byte; success is claimed only when the board prints that build ID | 6 of 6 checks passed | pass | `npm run test:server`, `npm run test:browser` |

## Every check

### Unit: 9 of 9 passed in 2 s

Source: `tests/unit`

- pass: the browser schema and the emulator have the same settings and defaults
- pass: settings validation
- pass: the virtual card is a valid FAT32 card according to dosfstools and mtools
- pass: hardware.yaml is consistent, and mistakes in it are found
- pass: the manifest and board_config.h agree on addresses
- pass: the shipped ELF was built from the shipped source
- pass: firmware sources contain nothing about simulation
- pass: project files cannot escape the workspace
- pass: the lockfile includes build binaries for Apple Silicon as well as Linux

### Engine: 26 of 26 passed in 27 s

Source: `tests/engine`

- pass: T04 moving the AD0 strap makes 0x68 NACK and 0x69 answer
- pass: T04 strap restored while running: firmware recovers on its own
- pass: T04 BMP280 SDO strap
- pass: T05 firmware parses a valid fix with the right coordinates
- pass: T05 every NMEA sentence has a valid checksum and arrives at 9600 baud
- pass: T05 fix loss and recovery, and a silent module
- pass: T05 a baud rate mismatch garbles GPS and is explained
- pass: T06 firmware writes a known CSV, reads it back, and the exported file matches
- pass: T06 write failure, card removal and recovery
- pass: T12 disconnecting each I2C sensor is visible in firmware, and it recovers
- pass: T12 bus faults: NACK, stuck SDA and BERR stop both sensors and clear again
- pass: T12 stuck readings keep answering with old data
- pass: invalid commands are rejected and change nothing
- pass: T01 the ELF boots at 80 MHz and prints its own build ID
- pass: T02 firmware compensates raw BMP280 counts: Bosch datasheet example
- pass: T02 pressure falls with altitude as in the ISA table
- pass: T03 a still IMU reads gravity, and tilt moves it between axes
- pass: T03 rotation shows on the gyro and returns to zero when it stops
- pass: T03 combined yaw, pitch and roll are estimated correctly
- pass: T07 the servo follows measured PWM, at a limited speed, within its limits
- pass: T07 without 5 V the shaft stays where it was while PWM continues in firmware
- pass: T11 pause freezes simulated time and output
- pass: T11 MCU reset restarts firmware but keeps time, pose, sensors and card
- pass: T11 power cycle returns to t = 0; scene reset only moves the platform
- pass: T13 a seeded, noisy scenario repeats bit for bit
- pass: noise has the configured size

### Server: 18 of 18 passed in 34 s

Source: `tests/server`

- pass: T16 the board receives exactly the simulated file, and its build ID confirms it
- pass: T16 a refused file is reported with the board’s own reason
- pass: T16 a silent board is never called a success
- pass: T16 other boards, other drives and invented paths are refused
- pass: T16 changed or broken code cannot be deployed, and settings change the wiring list
- pass: first start: known-good firmware runs without any action
- pass: T11 stop goes back to t = 0 and stays there until run
- pass: T09 editing C++ gives a new ELF and changed behaviour
- pass: T10 a syntax error blocks launch and points at the source line
- pass: T04 rebuilding for 0x69 finds the sensor after moving the strap
- pass: peripherals that are not simulated are reported, not faked
- pass: T14 project, settings and firmware survive a restart
- pass: restore starter code keeps the edited project as a backup
- pass: T15 a recorded scenario replays with the same settings and firmware output
- pass: exported ELF and BIN are the files that run
- pass: bad requests are refused
- pass: a build can be cancelled
- pass: a crashed emulator is reported and can be restarted

### Browser: 21 of 21 passed in 44 s

Source: `tests/browser`

- pass: files can be created, renamed and deleted
- pass: first start shows the project, bench, inspector and live output with no action
- pass: pause, run and stop
- pass: T08 moving the camera changes no pose, sensor or servo value
- pass: telemetry charts, SD files, exports and scenarios
- pass: typing a pitch tilts the bench, moves the servo, and the drawing agrees
- pass: out-of-range and non-numeric input is refused with a reason
- pass: losing the server is obvious, and the page recovers when it returns
- pass: dragging the gizmo tilts and moves the bench
- pass: clicking a part on the bench opens its properties
- pass: a fault set in the inspector shows in firmware and clears again
- pass: T16 deploy finds the board, copies the tested build and shows what the board answers
- pass: T09 edit C++, build and run, and the servo behaves differently
- pass: layout holds at 1280 × 720
- pass: layout holds at 1440 × 900
- pass: T10 a syntax error stops the run and its message opens the line
- pass: layout holds at 1920 × 1080
- pass: layout holds at 820 × 1100
- pass: clangd reports the mistake while typing and completes names
- pass: layout holds at 390 × 844
- pass: restore starter code asks first, then puts the original files back
