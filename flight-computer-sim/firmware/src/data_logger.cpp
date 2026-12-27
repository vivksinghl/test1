#include "data_logger.h"
#include <cstdio>
#include <cstring>

static const char kHeader[] =
    "t_ms,pitch_deg,roll_deg,yaw_deg,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,"
    "pressure_pa,temperature_c,altitude_m,gps_fix,latitude,longitude,satellites,servo_deg\r\n";

bool DataLogger::fail(FRESULT r) {
  error_ = r;
  if (open_) f_close(&file_);
  open_ = false;
  f_mount(nullptr, "", 0);
  return false;
}

// Writes a known file, reads it back and compares, so a bad card shows up at boot.
bool DataLogger::selfTest() {
  static const char expected[] = "id,value\r\n1,12.5\r\n2,-7.25\r\n3,1013.25\r\n";
  char actual[sizeof expected] = {};
  FIL f;
  UINT n = 0;
  FRESULT r = f_open(&f, "SELFTEST.CSV", FA_WRITE | FA_CREATE_ALWAYS);
  if (r == FR_OK) {
    r = f_write(&f, expected, sizeof expected - 1, &n);
    const FRESULT c = f_close(&f);
    if (r == FR_OK) r = c;
  }
  if (r == FR_OK) r = f_open(&f, "SELFTEST.CSV", FA_READ);
  if (r == FR_OK) {
    r = f_read(&f, actual, sizeof actual - 1, &n);
    f_close(&f);
    if (r == FR_OK && strcmp(actual, expected) != 0) r = FR_INT_ERR;
  }
  return r == FR_OK || fail(r);
}

bool DataLogger::begin() {
  open_ = false;
  FRESULT r = f_mount(&fs_, "", 1);
  if (r != FR_OK) return fail(r);
  if (!selfTest()) return false;
  r = FR_EXIST;
  for (unsigned i = 0; i < 100000 && r == FR_EXIST; i++) {
    snprintf(name_, sizeof name_, "FLT%05u.CSV", i % 100000u);
    r = f_open(&file_, name_, FA_WRITE | FA_CREATE_NEW);
  }
  if (r != FR_OK) return fail(r);
  open_ = true;
  return write(kHeader) && sync();
}

bool DataLogger::write(const char* text) {
  if (!open_) return false;
  UINT n = 0;
  const UINT length = strlen(text);
  const FRESULT r = f_write(&file_, text, length, &n);
  if (r != FR_OK) return fail(r);
  return n == length || fail(FR_DENIED);    // card full
}

bool DataLogger::sync() {
  if (!open_) return false;
  const FRESULT r = f_sync(&file_);
  return r == FR_OK || fail(r);
}
