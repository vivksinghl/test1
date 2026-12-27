#include "board.h"
#include "console.h"

namespace board {
I2C_HandleTypeDef i2c;
SPI_HandleTypeDef sdSpi;
UART_HandleTypeDef gpsUart;
UART_HandleTypeDef debugUart;
TIM_HandleTypeDef servoTimer;

[[noreturn]] void panic(const char* why) {
  console::printf("[PANIC] %s\r\n", why);
  console::flush();
  __disable_irq();
  while (true) { }
}

// 80 MHz from the internal HSI16 oscillator: 16 MHz / 1 * 10 / 2.
// The Nucleo has no HSE crystal fitted by default, so HSE is not used.
static void initClocks() {
  __HAL_RCC_PWR_CLK_ENABLE();
  if (HAL_PWREx_ControlVoltageScaling(PWR_REGULATOR_VOLTAGE_SCALE1) != HAL_OK) panic("voltage scaling");

  RCC_OscInitTypeDef osc = {};
  osc.OscillatorType = RCC_OSCILLATORTYPE_HSI;
  osc.HSIState = RCC_HSI_ON;
  osc.HSICalibrationValue = RCC_HSICALIBRATION_DEFAULT;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSI;
  osc.PLL.PLLM = 1;
  osc.PLL.PLLN = 10;
  osc.PLL.PLLP = RCC_PLLP_DIV7;
  osc.PLL.PLLQ = RCC_PLLQ_DIV2;
  osc.PLL.PLLR = RCC_PLLR_DIV2;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) panic("oscillator");

  RCC_ClkInitTypeDef clk = {};
  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV1;
  clk.APB2CLKDivider = RCC_HCLK_DIV1;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_4) != HAL_OK) panic("clock tree");
}

static void pins(GPIO_TypeDef* port, uint32_t mask, uint32_t mode, uint32_t pull, uint32_t af) {
  GPIO_InitTypeDef g = {};
  g.Pin = mask;
  g.Mode = mode;
  g.Pull = pull;
  g.Speed = GPIO_SPEED_FREQ_HIGH;
  g.Alternate = af;
  HAL_GPIO_Init(port, &g);
}

// A reset in the middle of a read leaves the sensor powered and still holding SDA low.
// Up to nine clock pulses let it finish its byte, then a STOP frees the bus.
static void releaseI2cBus() {
  HAL_GPIO_WritePin(SENSOR_I2C_PORT, SENSOR_I2C_SCL_PIN | SENSOR_I2C_SDA_PIN, GPIO_PIN_SET);
  pins(SENSOR_I2C_PORT, SENSOR_I2C_SCL_PIN | SENSOR_I2C_SDA_PIN, GPIO_MODE_OUTPUT_OD, GPIO_PULLUP, 0);
  auto wait = [] { for (volatile int i = 0; i < 100; i = i + 1) { } };   // at least 5 us
  auto set = [&](uint32_t pin, GPIO_PinState level) { HAL_GPIO_WritePin(SENSOR_I2C_PORT, pin, level); wait(); };
  wait();
  for (int i = 0; i < 9 && HAL_GPIO_ReadPin(SENSOR_I2C_PORT, SENSOR_I2C_SDA_PIN) == GPIO_PIN_RESET; i++) {
    set(SENSOR_I2C_SCL_PIN, GPIO_PIN_RESET);
    set(SENSOR_I2C_SCL_PIN, GPIO_PIN_SET);
  }
  set(SENSOR_I2C_SCL_PIN, GPIO_PIN_RESET);
  set(SENSOR_I2C_SDA_PIN, GPIO_PIN_RESET);
  set(SENSOR_I2C_SCL_PIN, GPIO_PIN_SET);
  set(SENSOR_I2C_SDA_PIN, GPIO_PIN_SET);
  // The GY-521 and BMP280 boards carry the real pull-up resistors. The weak internal
  // ones only keep the lines from floating when no module is connected.
  pins(SENSOR_I2C_PORT, SENSOR_I2C_SCL_PIN | SENSOR_I2C_SDA_PIN, GPIO_MODE_AF_OD, GPIO_PULLUP, SENSOR_I2C_AF);
}

static void initI2c() {
  releaseI2cBus();
  i2c.Instance = SENSOR_I2C;
  i2c.Init.Timing = 0x00702991;   // 400 kHz from 80 MHz PCLK1
  i2c.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
  i2c.Init.DualAddressMode = I2C_DUALADDRESS_DISABLE;
  i2c.Init.GeneralCallMode = I2C_GENERALCALL_DISABLE;
  i2c.Init.NoStretchMode = I2C_NOSTRETCH_DISABLE;
  if (HAL_I2C_Init(&i2c) != HAL_OK) panic("I2C1 init");
}

static void initUart(UART_HandleTypeDef& h, USART_TypeDef* instance, uint32_t baud) {
  h.Instance = instance;
  h.Init.BaudRate = baud;
  h.Init.WordLength = UART_WORDLENGTH_8B;
  h.Init.StopBits = UART_STOPBITS_1;
  h.Init.Parity = UART_PARITY_NONE;
  h.Init.Mode = UART_MODE_TX_RX;
  h.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  h.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&h) != HAL_OK) panic("UART init");
}

static void initSpi() {
  sdSpi.Instance = SD_SPI;
  sdSpi.Init.Mode = SPI_MODE_MASTER;
  sdSpi.Init.Direction = SPI_DIRECTION_2LINES;
  sdSpi.Init.DataSize = SPI_DATASIZE_8BIT;
  sdSpi.Init.CLKPolarity = SPI_POLARITY_LOW;
  sdSpi.Init.CLKPhase = SPI_PHASE_1EDGE;
  sdSpi.Init.NSS = SPI_NSS_SOFT;
  sdSpi.Init.BaudRatePrescaler = SPI_BAUDRATEPRESCALER_256;
  sdSpi.Init.FirstBit = SPI_FIRSTBIT_MSB;
  sdSpi.Init.TIMode = SPI_TIMODE_DISABLE;
  sdSpi.Init.CRCCalculation = SPI_CRCCALCULATION_DISABLE;
  sdSpi.Init.CRCPolynomial = 7;
  sdSpi.Init.NSSPMode = SPI_NSS_PULSE_DISABLE;
  if (HAL_SPI_Init(&sdSpi) != HAL_OK) panic("SPI2 init");
}

static void setSpiPrescaler(uint32_t prescaler) {
  __HAL_SPI_DISABLE(&sdSpi);
  MODIFY_REG(sdSpi.Instance->CR1, SPI_CR1_BR, prescaler);
  sdSpi.Init.BaudRatePrescaler = prescaler;
  __HAL_SPI_ENABLE(&sdSpi);
}
void sdSpiSlow() { setSpiPrescaler(SPI_BAUDRATEPRESCALER_256); }
void sdSpiFast() { setSpiPrescaler(SPI_BAUDRATEPRESCALER_8); }

static void initServoTimer() {
  servoTimer.Instance = SERVO_TIM;
  servoTimer.Init.Prescaler = HAL_RCC_GetPCLK1Freq() / 1000000 - 1;   // 1 us per count
  servoTimer.Init.CounterMode = TIM_COUNTERMODE_UP;
  servoTimer.Init.Period = SERVO_PERIOD_US - 1;
  servoTimer.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  servoTimer.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_ENABLE;
  if (HAL_TIM_PWM_Init(&servoTimer) != HAL_OK) panic("TIM3 init");
  TIM_OC_InitTypeDef oc = {};
  oc.OCMode = TIM_OCMODE_PWM1;
  oc.Pulse = (SERVO_MIN_US + SERVO_MAX_US) / 2;
  oc.OCPolarity = TIM_OCPOLARITY_HIGH;
  oc.OCFastMode = TIM_OCFAST_DISABLE;
  if (HAL_TIM_PWM_ConfigChannel(&servoTimer, &oc, SERVO_CHANNEL) != HAL_OK) panic("TIM3 channel");
}

void recoverI2c() {
  HAL_I2C_DeInit(&i2c);
  __HAL_RCC_I2C1_FORCE_RESET();
  __HAL_RCC_I2C1_RELEASE_RESET();
  initI2c();
}

void init() {
  HAL_Init();
  initClocks();

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_I2C1_CLK_ENABLE();
  __HAL_RCC_SPI2_CLK_ENABLE();
  __HAL_RCC_USART1_CLK_ENABLE();
  __HAL_RCC_USART2_CLK_ENABLE();
  __HAL_RCC_TIM3_CLK_ENABLE();

  pins(LED_PORT, LED_PIN, GPIO_MODE_OUTPUT_PP, GPIO_NOPULL, 0);
  pins(DEBUG_PORT, DEBUG_PINS, GPIO_MODE_AF_PP, GPIO_NOPULL, DEBUG_AF);
  pins(GPS_PORT, GPS_PINS, GPIO_MODE_AF_PP, GPIO_PULLUP, GPS_AF);
  HAL_GPIO_WritePin(SD_CS_PORT, SD_CS_PIN, GPIO_PIN_SET);
  pins(SD_CS_PORT, SD_CS_PIN, GPIO_MODE_OUTPUT_PP, GPIO_NOPULL, 0);
  pins(SD_SPI_PORT, SD_SPI_PINS, GPIO_MODE_AF_PP, GPIO_PULLUP, SD_SPI_AF);
  pins(SERVO_PORT, SERVO_PIN, GPIO_MODE_AF_PP, GPIO_NOPULL, SERVO_AF);

  initUart(debugUart, DEBUG_UART, DEBUG_BAUD);
  HAL_NVIC_SetPriority(USART2_IRQn, 6, 0);
  HAL_NVIC_EnableIRQ(USART2_IRQn);
  console::init();

  initUart(gpsUart, GPS_UART, GPS_BAUD);
  HAL_NVIC_SetPriority(USART1_IRQn, 5, 0);
  HAL_NVIC_EnableIRQ(USART1_IRQn);
  initI2c();
  initSpi();
  initServoTimer();
}
}  // namespace board

bool i2cRead(uint8_t address, uint8_t reg, uint8_t* data, uint16_t length) {
  if (HAL_I2C_Mem_Read(&board::i2c, address << 1, reg, I2C_MEMADD_SIZE_8BIT, data, length, 10) == HAL_OK) return true;
  // A plain NACK leaves the bus idle. Anything else needs a fresh peripheral.
  if (HAL_I2C_GetError(&board::i2c) != HAL_I2C_ERROR_AF) board::recoverI2c();
  return false;
}

bool i2cWrite(uint8_t address, uint8_t reg, uint8_t value) {
  if (HAL_I2C_Mem_Write(&board::i2c, address << 1, reg, I2C_MEMADD_SIZE_8BIT, &value, 1, 10) == HAL_OK) return true;
  if (HAL_I2C_GetError(&board::i2c) != HAL_I2C_ERROR_AF) board::recoverI2c();
  return false;
}

extern "C" void SysTick_Handler() { HAL_IncTick(); }
extern "C" void HardFault_Handler() { while (true) { } }
