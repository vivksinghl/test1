// Flight computer: reads the sensors, estimates attitude and altitude,
// tilts the servo to compensate for pitch, and logs to UART and microSD.
//
// Axes (right-handed): X right, Y forward, Z up. Pitch is nose-up positive,
// roll is right-side-down positive, yaw is counter-clockwise seen from above.
#include <cmath>
#include <cstdio>

#include "app_config.h"
#include "barometer.h"
#include "board.h"
#include "console.h"
#include "data_logger.h"
#include "gps.h"
#include "imu.h"
#include "servo.h"

namespace {
Imu imu;
Barometer barometer;
Gps gps;
Servo servo;
DataLogger logger;

struct State {
  ImuSample imu = {};
  float pitch = 0, roll = 0, yaw = 0;       // degrees
  float pressure = 0, temperature = 0, altitude = 0;
} state;

constexpr uint32_t kRetryMs = 1000;
constexpr float kDegPerRad = 57.29578f;

// A device that reports every change of health once, and retries while it is down.
struct Health {
  const char* name;
  bool ok = false;
  uint32_t lastTry = 0;
  bool shouldRetry(uint32_t now) const { return !ok && now - lastTry >= kRetryMs; }
};
Health imuHealth{"MPU6050"}, baroHealth{"BMP280"}, gpsHealth{"GPS"}, sdHealth{"SD"};

bool startImu() {
  imuHealth.lastTry = HAL_GetTick();
  const bool ok = imu.begin();
  if (ok) console::printf("[OK] MPU6050 at 0x%02X, WHO_AM_I=0x%02X\r\n", MPU6050_ADDRESS, imu.whoAmI());
  return imuHealth.ok = ok;
}
bool startBarometer() {
  baroHealth.lastTry = HAL_GetTick();
  const bool ok = barometer.begin();
  if (ok) console::printf("[OK] BMP280 at 0x%02X, chip ID=0x%02X\r\n", BMP280_ADDRESS, barometer.chipId());
  return baroHealth.ok = ok;
}
bool startLogger() {
  sdHealth.lastTry = HAL_GetTick();
  const bool ok = logger.begin();
  if (ok) console::printf("[OK] SD self-test passed, logging to %s\r\n", logger.fileName());
  return sdHealth.ok = ok;
}

void updateAttitude(float dt) {
  ImuSample s;
  if (!imu.read(s)) {
    imuHealth.ok = false;
    imuHealth.lastTry = HAL_GetTick();
    console::printf("[FAULT] MPU6050 stopped responding at 0x%02X\r\n", MPU6050_ADDRESS);
    return;
  }
  state.imu = s;
  const float accelPitch = atan2f(s.ay, sqrtf(s.ax * s.ax + s.az * s.az)) * kDegPerRad;
  const float accelRoll = atan2f(-s.ax, s.az) * kDegPerRad;
  static bool seeded = false;
  if (!seeded) {
    state.pitch = accelPitch;
    state.roll = accelRoll;
    seeded = true;
  }
  // Body rates to Euler rates, for the yaw-pitch-roll order used here.
  const float phi = state.roll / kDegPerRad, theta = state.pitch / kDegPerRad;
  const float pitchRate = s.gx * cosf(phi) + s.gz * sinf(phi);
  const float yawRate = (s.gz * cosf(phi) - s.gx * sinf(phi)) / fmaxf(cosf(theta), 0.05f);
  const float rollRate = s.gy - yawRate * sinf(theta);
  state.pitch = ATTITUDE_GYRO_WEIGHT * (state.pitch + pitchRate * dt) + (1 - ATTITUDE_GYRO_WEIGHT) * accelPitch;
  float roll = state.roll + rollRate * dt;
  float error = accelRoll - roll;           // take the short way around +/-180
  if (error > 180) error -= 360;
  if (error < -180) error += 360;
  roll += (1 - ATTITUDE_GYRO_WEIGHT) * error;
  state.roll = roll > 180 ? roll - 360 : (roll < -180 ? roll + 360 : roll);
  state.yaw += yawRate * dt;                // gyro only, so yaw drifts on real hardware
  if (state.yaw > 180) state.yaw -= 360;
  if (state.yaw < -180) state.yaw += 360;
}

void updateAltitude() {
  float p, t;
  if (!barometer.read(p, t)) {
    baroHealth.ok = false;
    baroHealth.lastTry = HAL_GetTick();
    console::printf("[FAULT] BMP280 read failed at 0x%02X\r\n", BMP280_ADDRESS);
    return;
  }
  state.pressure = p;
  state.temperature = t;
  state.altitude = Barometer::altitudeMeters(p, REFERENCE_PRESSURE_PA);
}

void updateGpsHealth() {
  const bool alive = gps.alive();
  if (alive != gpsHealth.ok) {
    console::printf(alive ? "[OK] GPS sentences received\r\n" : "[FAULT] GPS silent for 3 s\r\n");
    gpsHealth.ok = alive;
  }
  static bool hadFix = false;
  if (gps.fix().valid != hadFix) {
    hadFix = gps.fix().valid;
    console::printf(hadFix ? "[OK] GPS fix acquired\r\n" : "[WARN] GPS fix lost\r\n");
  }
}

void telemetry(uint32_t now) {
  const ImuSample& s = state.imu;
  const GpsFix& g = gps.fix();
  console::printf("[DATA] t=%lu pitch=%.2f roll=%.2f yaw=%.2f alt=%.2f p=%.1f temp=%.2f "
                  "fix=%d lat=%.6f lon=%.6f sats=%d servo=%.1f ok=%d%d%d%d\r\n",
                  now, state.pitch, state.roll, state.yaw, state.altitude, state.pressure, state.temperature,
                  g.valid, g.latitude, g.longitude, g.satellites, servo.commanded(),
                  imuHealth.ok, baroHealth.ok, gpsHealth.ok, sdHealth.ok);

  if (!sdHealth.ok) return;
  char row[256];
  snprintf(row, sizeof row,
           "%lu,%.2f,%.2f,%.2f,%.4f,%.4f,%.4f,%.2f,%.2f,%.2f,%.1f,%.2f,%.2f,%d,%.6f,%.6f,%d,%.1f\r\n",
           now, state.pitch, state.roll, state.yaw, s.ax, s.ay, s.az, s.gx, s.gy, s.gz,
           state.pressure, state.temperature, state.altitude, g.valid, g.latitude, g.longitude,
           g.satellites, servo.commanded());
  static uint32_t lastSync = 0;
  bool ok = logger.write(row);
  if (ok && now - lastSync >= SD_SYNC_PERIOD_MS) {
    lastSync = now;
    ok = logger.sync();
  }
  if (!ok) {
    sdHealth.ok = false;
    sdHealth.lastTry = now;
    console::printf("[FAULT] SD write failed (FatFs error %d)\r\n", logger.lastError());
  }
}
}  // namespace

int main() {
  board::init();
  console::printf("\r\n[BOOT] Flight computer, NUCLEO-L476RG, build %s, %lu MHz\r\n",
                  console::buildId(), HAL_RCC_GetSysClockFreq() / 1000000);
  servo.begin();
  gps.begin();
  if (!startImu()) console::printf("[FAULT] MPU6050 not found at 0x%02X\r\n", MPU6050_ADDRESS);
  if (!startBarometer()) console::printf("[FAULT] BMP280 not found at 0x%02X\r\n", BMP280_ADDRESS);
  if (!startLogger()) console::printf("[FAULT] SD card not usable (FatFs error %d)\r\n", logger.lastError());

  uint32_t lastImu = HAL_GetTick(), lastBaro = lastImu, lastTelemetry = lastImu;
  while (true) {
    const uint32_t now = HAL_GetTick();
    gps.poll();
    updateGpsHealth();

    if (now - lastImu >= 10) {              // 100 Hz
      const float dt = (now - lastImu) / 1000.0f;
      lastImu = now;
      if (imuHealth.ok) updateAttitude(dt);
      // Without a working IMU, hold the servo at neutral.
      servo.write(SERVO_CENTER_DEG - (imuHealth.ok ? SERVO_GAIN * state.pitch : 0.0f));
    }
    if (now - lastBaro >= 40) {             // 25 Hz
      lastBaro = now;
      if (baroHealth.ok) updateAltitude();
    }
    if (now - lastTelemetry >= TELEMETRY_PERIOD_MS) {
      lastTelemetry = now;
      telemetry(now);
      HAL_GPIO_WritePin(LED_PORT, LED_PIN, (now / 500) % 2 ? GPIO_PIN_SET : GPIO_PIN_RESET);
    }

    if (imuHealth.shouldRetry(now)) startImu();
    if (baroHealth.shouldRetry(now)) startBarometer();
    if (sdHealth.shouldRetry(now)) startLogger();
    __WFI();                                // sleep until the next interrupt
  }
}
