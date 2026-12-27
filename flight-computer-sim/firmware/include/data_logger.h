#pragma once
#include "ff.h"

// CSV log on the FAT-formatted microSD card.
class DataLogger {
 public:
  bool begin();                         // mount, self-test, open the next FLTnnnnn.CSV
  bool write(const char* text);
  bool sync();
  bool ready() const { return open_; }
  const char* fileName() const { return name_; }
  FRESULT lastError() const { return error_; }
 private:
  bool fail(FRESULT r);
  bool selfTest();
  FATFS fs_ = {};
  FIL file_ = {};
  bool open_ = false;
  char name_[13] = "";
  FRESULT error_ = FR_OK;
};
