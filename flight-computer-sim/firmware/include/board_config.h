// Wiring of the flight computer. Must match hardware.yaml and the real board.
#pragma once
#include "stm32l4xx_hal.h"

// I2C1, 400 kHz: MPU6050 and BMP280. PB8 = SCL (D15), PB9 = SDA (D14).
#define SENSOR_I2C          I2C1
#define SENSOR_I2C_PORT     GPIOB
#define SENSOR_I2C_SCL_PIN  GPIO_PIN_8
#define SENSOR_I2C_SDA_PIN  GPIO_PIN_9
#define SENSOR_I2C_AF       GPIO_AF4_I2C1

// 7-bit addresses, selected by a strap on each module.
#define MPU6050_ADDRESS     0x68   // AD0 low = 0x68, AD0 high = 0x69
#define BMP280_ADDRESS      0x76   // SDO low = 0x76, SDO high = 0x77

// SPI2: microSD. PB13 = SCK, PB14 = MISO, PB15 = MOSI, PB12 = CS.
// SPI1 is avoided because its SCK (PA5) also drives the green LED LD2.
#define SD_SPI              SPI2
#define SD_SPI_PORT         GPIOB
#define SD_SPI_PINS         (GPIO_PIN_13 | GPIO_PIN_14 | GPIO_PIN_15)
#define SD_SPI_AF           GPIO_AF5_SPI2
#define SD_CS_PORT          GPIOB
#define SD_CS_PIN           GPIO_PIN_12

// USART1: GPS. PA9 = TX to GPS RXD (D8), PA10 = RX from GPS TXD (D2).
#define GPS_UART            USART1
#define GPS_BAUD            9600
#define GPS_PORT            GPIOA
#define GPS_PINS            (GPIO_PIN_9 | GPIO_PIN_10)
#define GPS_AF              GPIO_AF7_USART1

// USART2: debug console through the ST-LINK USB port. PA2 = TX, PA3 = RX.
#define DEBUG_UART          USART2
#define DEBUG_BAUD          115200
#define DEBUG_PORT          GPIOA
#define DEBUG_PINS          (GPIO_PIN_2 | GPIO_PIN_3)
#define DEBUG_AF            GPIO_AF7_USART2

// TIM3 channel 2: servo signal on PC7 (D9). Servo power is a separate 5 V supply.
#define SERVO_TIM           TIM3
#define SERVO_CHANNEL       TIM_CHANNEL_2
#define SERVO_PORT          GPIOC
#define SERVO_PIN           GPIO_PIN_7
#define SERVO_AF            GPIO_AF2_TIM3
#define SERVO_PERIOD_US     20000  // 50 Hz
#define SERVO_MIN_US        500    // pulse at 0 degrees
#define SERVO_MAX_US        2500   // pulse at 180 degrees

// LD2, the green user LED: heartbeat.
#define LED_PORT            GPIOA
#define LED_PIN             GPIO_PIN_5
