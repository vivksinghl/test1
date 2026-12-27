#pragma once
#include <cstdint>

// BMP280 driver. The chip returns raw counts; compensation runs here, using
// the calibration words stored in the chip (Bosch datasheet, section 3.11.3).
class Barometer {
 public:
  bool begin();
  bool read(float& pressurePa, float& temperatureC);
  uint8_t chipId() const { return id_; }
  static float altitudeMeters(float pressurePa, float referencePa);
 private:
  uint8_t id_ = 0;
  uint16_t t1_ = 0, p1_ = 0;
  int16_t t2_ = 0, t3_ = 0;
  int16_t p2_ = 0, p3_ = 0, p4_ = 0, p5_ = 0, p6_ = 0, p7_ = 0, p8_ = 0, p9_ = 0;
};
