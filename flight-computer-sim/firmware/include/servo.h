#pragma once
class Servo {
 public:
  void begin();
  void write(float degrees);            // clamped to SERVO_MIN_DEG..SERVO_MAX_DEG
  float commanded() const { return degrees_; }
 private:
  float degrees_ = 90.0f;
};
