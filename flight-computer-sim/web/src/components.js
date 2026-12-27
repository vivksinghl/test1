// Fixed facts about each part, shown in the inspector. The wiring matches firmware/hardware.yaml.
export const COMPONENTS = [
  { id: 'stm32', name: 'NUCLEO-L476RG', role: 'Flight computer, STM32L476RG at 80 MHz', bus: ['0x'], wiring: [['Console', 'USART2, PA2 and PA3'], ['LD2', 'PA5'], ['B1', 'PC13']] },
  { id: 'mpu6050', name: 'MPU6050', role: 'Accelerometer and gyro, GY-521 board', bus: ['MPU6050', '0x68', '0x69'], wiring: [['SCL', 'PB8 (D15)'], ['SDA', 'PB9 (D14)'], ['VCC', '3.3 V']] },
  { id: 'bmp280', name: 'BMP280', role: 'Pressure and temperature', bus: ['BMP280', '0x76', '0x77'], wiring: [['SCL', 'PB8 (D15)'], ['SDA', 'PB9 (D14)'], ['VCC', '3.3 V']] },
  { id: 'gps', name: 'ATGM336H', role: 'GPS receiver, NMEA over UART', bus: ['GPS'], wiring: [['TX', 'PA10 (D2)'], ['RX', 'PA9 (D8)'], ['VCC', '3.3 V']] },
  { id: 'sd', name: 'microSD module', role: '32 GB card, FAT32 over SPI', bus: ['SD'], wiring: [['SCK', 'PB13'], ['MISO', 'PB14'], ['MOSI', 'PB15'], ['CS', 'PB12']] },
  { id: 'servo', name: 'SG90 servo', role: 'Position servo, 50 Hz PWM', bus: ['SG90'], wiring: [['Signal', 'PC7 (D9), TIM3_CH2'], ['VCC', '5 V, separate supply']] },
];
export const UNSUPPORTED_FAULTS = ['Brown-out and supply noise', 'Loose or intermittent wires', 'Signal ringing and wrong pull-ups', 'Servo stall and gear wear', 'Bad SD sectors on read', 'GPS multipath and jamming'];
