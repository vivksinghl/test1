#pragma once
#include <cstdint>

struct ImuSample {
  float ax, ay, az;       // specific force in g; +1 g on Z when level
  float gx, gy, gz;       // angular rate in degrees per second
  float temperature;      // die temperature in C
};

// MPU6050 driver: +/-4 g, +/-500 deg/s, 44 Hz low-pass, 100 Hz samples.
class Imu {
 public:
  bool begin();
  bool read(ImuSample& out);
  uint8_t whoAmI() const { return id_; }
 private:
  uint8_t id_ = 0;
};
