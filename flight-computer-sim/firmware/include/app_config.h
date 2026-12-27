// Behaviour you are most likely to change. Edit, then press Build & Run.
#pragma once

// Servo tilt compensation: servo angle = 90 - SERVO_GAIN * pitch (degrees).
// Try 2.0f for twice the response, or -1.0f to reverse the direction.
#define SERVO_GAIN            1.0f
#define SERVO_CENTER_DEG      90.0f
#define SERVO_MIN_DEG         10.0f
#define SERVO_MAX_DEG         170.0f

// Reference pressure for altitude 0 m.
#define REFERENCE_PRESSURE_PA 101325.0f

// Complementary filter: share of the gyro path (the rest is the accelerometer).
#define ATTITUDE_GYRO_WEIGHT  0.98f

#define TELEMETRY_PERIOD_MS   100   // UART and SD log rate
#define SD_SYNC_PERIOD_MS     1000  // how often the log is flushed to the card
