#pragma once
#include <cstdint>

struct GpsFix {
  bool valid = false;
  double latitude = 0, longitude = 0;   // degrees, north and east positive
  float altitudeMsl = 0;                // m
  float speedMps = 0;
  float courseDeg = 0;
  int satellites = 0;
  char utc[11] = "";                    // hhmmss.sss
};

// NMEA parser for the ATGM336H. Bytes arrive by USART1 interrupt.
class Gps {
 public:
  void begin();
  void poll();                          // parse everything received so far
  bool alive() const;                   // a valid sentence within the last 3 s
  const GpsFix& fix() const { return fix_; }
  uint32_t sentences() const { return sentences_; }
  uint32_t checksumErrors() const { return checksumErrors_; }
 private:
  void parseLine();
  char line_[100] = {};
  unsigned length_ = 0;
  uint32_t lastSentenceMs_ = 0;
  uint32_t sentences_ = 0, checksumErrors_ = 0;
  GpsFix fix_;
};
