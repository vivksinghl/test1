# Dependencies

Versions are pinned. Tools are checked against SHA-256 sums in `scripts/install.mjs`, npm packages against `package-lock.json`. "Verified" means used by the passing tests on Linux.

## Tools, downloaded into `.tools/`

| Tool | Version | Licence | Purpose | Verified |
|---|---|---|---|---|
| [Renode](https://github.com/renode/renode) | 1.16.1 | MIT | Emulator | Linux. Mac file checked, not run |
| [xPack GNU Arm Embedded GCC](https://github.com/xpack-dev-tools/arm-none-eabi-gcc-xpack) | 14.2.1-1.1 | GPL-3.0 with runtime exception | Compiler | Linux. Mac file checked, not run |
| [xPack CMake](https://github.com/xpack-dev-tools/cmake-xpack) | 3.31.9-1 | BSD-3-Clause | Build | Linux. Mac file checked, not run |
| [xPack Ninja](https://github.com/xpack-dev-tools/ninja-build-xpack) | 1.13.1-1 | Apache-2.0 | Build | Linux. Mac file checked, not run |
| [clangd](https://github.com/clangd/clangd) | 21.1.8 | Apache-2.0 with LLVM exception | Completion and live errors. Optional | Linux. Mac file checked, not run |

## In `firmware/vendor/`, with their licence files

| Source | Version | Licence | Purpose |
|---|---|---|---|
| [CMSIS core](https://github.com/ARM-software/CMSIS_5) | 5.9.0 | Apache-2.0 | Cortex-M headers |
| [cmsis_device_l4](https://github.com/STMicroelectronics/cmsis_device_l4) | 1.7.5 | Apache-2.0 | STM32L476 registers |
| [stm32l4xx_hal_driver](https://github.com/STMicroelectronics/stm32l4xx_hal_driver) | 1.13.6 | BSD-3-Clause | ST HAL |
| [FatFs](https://github.com/STMicroelectronics/stm32_mw_fatfs) | R0.16 | FatFs licence (BSD style) | FAT32 on the card |

## npm

| Package | Version | Licence | Purpose |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | Interface |
| react-resizable-panels | 4.28.1 | MIT | Resizable layout |
| monaco-editor | 0.58.0 | MIT | Code editor |
| three | 0.188.0 | MIT | 3D view |
| uplot | 1.6.32 | MIT | Charts |
| ws | 8.23.4 | MIT | WebSocket server |
| yaml | 2.9.1 | ISC | Reads `hardware.yaml` |
| dompurify | 3.5.2 | MPL-2.0 or Apache-2.0 | Used by Monaco. Raised from Monaco's own version, which has known vulnerabilities |
| vite, @vitejs/plugin-react | 8.4.6, 6.4.0 | MIT | Builds the web app |
| @playwright/test | 1.63.0 | Apache-2.0 | Browser tests only |
