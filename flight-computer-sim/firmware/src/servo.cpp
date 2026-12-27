#include "servo.h"
#include "app_config.h"
#include "board.h"

void Servo::begin() {
  write(SERVO_CENTER_DEG);
  HAL_TIM_PWM_Start(&board::servoTimer, SERVO_CHANNEL);
}

void Servo::write(float degrees) {
  if (degrees < SERVO_MIN_DEG) degrees = SERVO_MIN_DEG;
  if (degrees > SERVO_MAX_DEG) degrees = SERVO_MAX_DEG;
  degrees_ = degrees;
  const float us = SERVO_MIN_US + (SERVO_MAX_US - SERVO_MIN_US) * degrees / 180.0f;
  __HAL_TIM_SET_COMPARE(&board::servoTimer, SERVO_CHANNEL, static_cast<uint32_t>(us + 0.5f));
}
