#include "imu.h"
#include "board.h"

namespace {
// Register map: InvenSense RM-MPU-6000A-00.
constexpr uint8_t SMPLRT_DIV = 0x19, CONFIG = 0x1A, GYRO_CONFIG = 0x1B, ACCEL_CONFIG = 0x1C;
constexpr uint8_t ACCEL_XOUT_H = 0x3B, PWR_MGMT_1 = 0x6B, WHO_AM_I = 0x75;
constexpr float kAccelLsbPerG = 8192.0f;    // +/-4 g
constexpr float kGyroLsbPerDps = 65.5f;     // +/-500 deg/s

int16_t be16(const uint8_t* p) { return static_cast<int16_t>((p[0] << 8) | p[1]); }
}

bool Imu::begin() {
  if (!i2cRead(MPU6050_ADDRESS, WHO_AM_I, &id_, 1)) return false;
  if (id_ != 0x68) return false;            // 0x68 whichever way AD0 is strapped
  if (!i2cWrite(MPU6050_ADDRESS, PWR_MGMT_1, 0x80)) return false;   // device reset
  HAL_Delay(100);
  if (!i2cWrite(MPU6050_ADDRESS, PWR_MGMT_1, 0x01)) return false;   // wake, gyro clock
  HAL_Delay(10);
  return i2cWrite(MPU6050_ADDRESS, CONFIG, 0x03)          // 44 Hz low-pass, 1 kHz base rate
      && i2cWrite(MPU6050_ADDRESS, SMPLRT_DIV, 9)         // 1 kHz / (1 + 9) = 100 Hz
      && i2cWrite(MPU6050_ADDRESS, GYRO_CONFIG, 0x08)     // +/-500 deg/s
      && i2cWrite(MPU6050_ADDRESS, ACCEL_CONFIG, 0x08);   // +/-4 g
}

bool Imu::read(ImuSample& s) {
  uint8_t d[14];                            // one burst, so all axes share a sample
  if (!i2cRead(MPU6050_ADDRESS, ACCEL_XOUT_H, d, sizeof d)) return false;
  s.ax = be16(d + 0) / kAccelLsbPerG;
  s.ay = be16(d + 2) / kAccelLsbPerG;
  s.az = be16(d + 4) / kAccelLsbPerG;
  s.temperature = be16(d + 6) / 340.0f + 36.53f;
  s.gx = be16(d + 8) / kGyroLsbPerDps;
  s.gy = be16(d + 10) / kGyroLsbPerDps;
  s.gz = be16(d + 12) / kGyroLsbPerDps;
  return true;
}
