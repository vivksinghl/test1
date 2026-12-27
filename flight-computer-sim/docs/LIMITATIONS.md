# Limitations

A program that works here is likely to be right about registers, protocols, addresses and logic. It is not proven to work electrically or at the exact timing of the real board.

## Emulated processor

- About one instruction per clock cycle at 80 MHz. Flash wait states and bus contention are missing, so tight code runs somewhat faster than on the board.
- Emulated: GPIO, RCC, PWR, FLASH control, USART1 to 3, I2C1 to 3, SPI1 to 3, basic use of the timers (counting up, update interrupts, PWM), SysTick and the interrupt controller.
- Not emulated: DMA, ADC, DAC, RTC, watchdogs, EXTI interrupts, USB, CAN, TIM1, TIM8 and TIM15 to TIM17. Using one shows a message above the serial output. It does not pretend to work.
- UART supports 8 data bits, no parity, one stop bit.
- SPI bytes finish at once. UART and I2C bytes take their proper time.
- A chip reset in the middle of an I2C transfer never leaves a sensor holding the bus. On the board it can, and the firmware releases the bus at start-up.
- After an address is refused, the I2C model sends STOP by itself. Check this error path on the real board.

## Parts

| Part | Simplified |
|---|---|
| MPU6050 | The low-pass filter is a single pole. No temperature drift, interrupt pin, FIFO or motion processor. |
| BMP280 | Uses the calibration constants of the datasheet example. The pressure filter is modelled. |
| ATGM336H | Ignores commands sent to it. Always 9 satellites when it has a fix, and no position noise. |
| microSD | SPI mode only. Reads never fail. |
| SG90 | Constant speed towards the target, with no load, inertia, dead band or jitter. |

Pressure follows the standard atmosphere. The temperature setting does not change how pressure falls with altitude.

## Bench

Motion follows speed and acceleration limits. There is no wind, thrust, drag or vibration. Setting a pose moves the bench there along a smooth path.

## Faults it cannot show

Supply dips, loose wires, signal ringing, missing pull-ups, a stalled servo, damaged SD sectors and GPS multipath. The Faults tab lists them too.

## App

- One person on one computer. The server accepts connections from this computer only and has no login.
- Your code is compiled and emulated, never run on your computer directly. A build uses your project's own `CMakeLists.txt`, which can run commands, so open only projects you trust.
- Smaller screens show one view at a time.
