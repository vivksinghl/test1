#pragma once
#include "board_config.h"

namespace board {
extern I2C_HandleTypeDef i2c;
extern SPI_HandleTypeDef sdSpi;
extern UART_HandleTypeDef gpsUart;
extern UART_HandleTypeDef debugUart;
extern TIM_HandleTypeDef servoTimer;

void init();              // clocks, pins and all peripherals
void recoverI2c();        // re-initialise I2C1 after a bus fault
void sdSpiSlow();         // 312.5 kHz, for card identification
void sdSpiFast();         // 10 MHz, for data
[[noreturn]] void panic(const char* why);
}

// Reads/writes device registers over I2C. Returns false on NACK or timeout.
bool i2cRead(uint8_t address, uint8_t reg, uint8_t* data, uint16_t length);
bool i2cWrite(uint8_t address, uint8_t reg, uint8_t value);
