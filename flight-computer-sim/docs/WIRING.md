# Wiring and first power-up

These pins are **proposed**. They come from ST's documents (UM1724 for the headers, DS10198 table 17 for pin functions) and have not been tried on a board. The simulator uses exactly this wiring. `firmware/hardware.yaml` holds it in machine-readable form.

## Connections

| Module | Module pin | NUCLEO pin | Header |
|---|---|---|---|
| MPU6050 | SCL | PB8 | D15 |
| | SDA | PB9 | D14 |
| | VCC, GND | 3V3, GND | |
| | AD0 | GND (address 0x68) | |
| BMP280 | SCL | PB8 | D15 |
| | SDA | PB9 | D14 |
| | VCC, GND | 3V3, GND | |
| | CSB | 3V3 (selects I2C) | |
| | SDO | GND (address 0x76) | |
| ATGM336H | TXD | PA10 | D2 |
| | RXD | PA9 | D8 |
| | VCC, GND | 3V3, GND | |
| microSD | SCK | PB13 | CN10 pin 30 |
| | MISO | PB14 | CN10 pin 28 |
| | MOSI | PB15 | CN10 pin 26 |
| | CS | PB12 | CN10 pin 16 |
| | VCC, GND | See check 2, GND | |
| SG90 | Signal (orange) | PC7 | D9 |
| | Red | **Separate 5 V supply** | |
| | Brown | Supply ground **and** NUCLEO GND | |

SPI1 is avoided because its clock pin, PA5, also drives the green LED.

Never power the servo from the NUCLEO's 3.3 V pin. It can draw hundreds of milliamps when it starts or stalls.

## Checklist

Power off before every wiring change.

1. Read the labels on each module. Boards sold under the same name differ in pin order.
2. microSD module: if it carries a voltage regulator (a small three-legged part), power it from 5 V. Otherwise use 3.3 V. Then measure MISO and check that it never exceeds 3.3 V.
3. With only the NUCLEO on USB, export the BIN and copy it onto the NUCLEO drive. Open the serial port at 115200 baud. Expect `[BOOT] Flight computer, NUCLEO-L476RG` followed by faults for each missing part.
4. Add the MPU6050. Expect `[OK] MPU6050 at 0x68`. If it reports a different WHO_AM_I value, the chip is a relative of the MPU6050.
5. Lay the bench flat. Expect pitch and roll within a few degrees. Lift the front and check that pitch goes **positive**. If not, the module is mounted differently and the axes in `firmware/src/imu.cpp` need changing.
6. Add the BMP280. Expect `[OK] BMP280 at 0x76, chip ID=0x58`. ID 0x60 means it is a BME280. If nothing is found, try 0x77.
7. Compare the pressure with a weather station, corrected for your altitude. Set `REFERENCE_PRESSURE_PA` to the sea-level value.
8. Add the GPS near a window. A first fix can take minutes. If it stays silent, try 115200 baud in `board_config.h`.
9. Format the card as FAT32 on your computer. Add the module. Expect `[OK] SD self-test passed`.
10. Check the servo pulse with a scope or logic analyser before connecting the servo: 1500 µs every 20 ms when level.
11. Connect the servo without its horn. Tilt slowly. If it buzzes at the ends, narrow `SERVO_MIN_US` and `SERVO_MAX_US`.
12. Save a log from the same motion on the real board and in the simulator, and compare them.
