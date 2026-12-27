#include "barometer.h"
#include "board.h"
#include <cmath>

namespace {
constexpr uint8_t CALIB = 0x88, CHIP_ID = 0xD0, SOFT_RESET = 0xE0, STATUS = 0xF3;
constexpr uint8_t CTRL_MEAS = 0xF4, CONFIG = 0xF5, PRESS_MSB = 0xF7;
uint16_t le16(const uint8_t* p) { return static_cast<uint16_t>(p[0] | (p[1] << 8)); }
}

bool Barometer::begin() {
  if (!i2cRead(BMP280_ADDRESS, CHIP_ID, &id_, 1)) return false;
  if (id_ != 0x58) return false;            // 0x60 would be a BME280
  if (!i2cWrite(BMP280_ADDRESS, SOFT_RESET, 0xB6)) return false;
  HAL_Delay(5);
  uint8_t status = 1;
  for (int i = 0; i < 10 && (status & 1); i++) {   // wait for the NVM copy
    if (!i2cRead(BMP280_ADDRESS, STATUS, &status, 1)) return false;
    HAL_Delay(1);
  }
  uint8_t c[24];
  if (!i2cRead(BMP280_ADDRESS, CALIB, c, sizeof c)) return false;
  t1_ = le16(c);       t2_ = le16(c + 2);   t3_ = le16(c + 4);
  p1_ = le16(c + 6);   p2_ = le16(c + 8);   p3_ = le16(c + 10);
  p4_ = le16(c + 12);  p5_ = le16(c + 14);  p6_ = le16(c + 16);
  p7_ = le16(c + 18);  p8_ = le16(c + 20);  p9_ = le16(c + 22);
  if (p1_ == 0) return false;               // would divide by zero below
  if (!i2cWrite(BMP280_ADDRESS, CONFIG, 0x00)) return false;      // no IIR filter, 0.5 ms standby
  if (!i2cWrite(BMP280_ADDRESS, CTRL_MEAS, 0x57)) return false;   // temp x2, pressure x16, normal mode
  HAL_Delay(50);   // the first conversion takes up to 43 ms; until then there is no data to read
  return true;
}

bool Barometer::read(float& pressurePa, float& temperatureC) {
  uint8_t d[6];
  if (!i2cRead(BMP280_ADDRESS, PRESS_MSB, d, sizeof d)) return false;
  const int32_t rawP = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4);
  const int32_t rawT = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4);
  if (rawP == 0x80000 || rawT == 0x80000) return false;   // no conversion finished yet

  // Integer compensation from the Bosch datasheet.
  int32_t v1 = ((((rawT >> 3) - (static_cast<int32_t>(t1_) << 1))) * t2_) >> 11;
  int32_t v2 = (((((rawT >> 4) - t1_) * ((rawT >> 4) - t1_)) >> 12) * t3_) >> 14;
  const int32_t tFine = v1 + v2;
  temperatureC = ((tFine * 5 + 128) >> 8) / 100.0f;

  int64_t a = static_cast<int64_t>(tFine) - 128000;
  int64_t b = a * a * p6_;
  b += (a * p5_) * 131072;
  b += static_cast<int64_t>(p4_) << 35;
  a = ((a * a * p3_) >> 8) + ((a * p2_) * 4096);
  a = (((static_cast<int64_t>(1) << 47) + a) * p1_) >> 33;
  if (a == 0) return false;
  int64_t p = 1048576 - rawP;
  p = (((p << 31) - b) * 3125) / a;
  const int64_t c1 = (static_cast<int64_t>(p9_) * (p >> 13) * (p >> 13)) >> 25;
  const int64_t c2 = (static_cast<int64_t>(p8_) * p) >> 19;
  p = ((p + c1 + c2) >> 8) + (static_cast<int64_t>(p7_) << 4);
  pressurePa = static_cast<float>(p) / 256.0f;
  return true;
}

float Barometer::altitudeMeters(float pressurePa, float referencePa) {
  return 44330.77f * (1.0f - powf(pressurePa / referencePa, 0.190263f));
}
