#include "gps.h"
#include "board.h"
#include <cstdlib>
#include <cstring>

namespace {
constexpr unsigned kSize = 512;
volatile uint8_t ring[kSize];
volatile unsigned head = 0, tail = 0;

int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

// NMEA angles are ddmm.mmmm: whole degrees and decimal minutes.
double angle(const char* text, const char* hemisphere) {
  const double v = strtod(text, nullptr);
  const int degrees = static_cast<int>(v / 100.0);
  const double r = degrees + (v - degrees * 100.0) / 60.0;
  return (*hemisphere == 'S' || *hemisphere == 'W') ? -r : r;
}
}

void Gps::begin() { SET_BIT(GPS_UART->CR1, USART_CR1_RXNEIE); }

bool Gps::alive() const { return sentences_ > 0 && HAL_GetTick() - lastSentenceMs_ < 3000; }

void Gps::poll() {
  while (tail != head) {
    const char c = static_cast<char>(ring[tail]);
    tail = (tail + 1) % kSize;
    if (c == '$') length_ = 0;
    if (c == '\r' || c == '\n') {
      if (length_ > 0) { line_[length_] = 0; parseLine(); }
      length_ = 0;
    } else if (length_ < sizeof line_ - 1) {
      line_[length_++] = c;
    }
  }
  if (!alive()) fix_.valid = false;
}

void Gps::parseLine() {
  char* star = strchr(line_, '*');
  if (line_[0] != '$' || !star || strlen(star) < 3) { checksumErrors_++; return; }
  uint8_t sum = 0;
  for (char* p = line_ + 1; p < star; p++) sum ^= static_cast<uint8_t>(*p);
  if (sum != ((hexDigit(star[1]) << 4) | hexDigit(star[2]))) { checksumErrors_++; return; }
  *star = 0;
  sentences_++;
  lastSentenceMs_ = HAL_GetTick();

  char* field[20] = {};
  int n = 0;
  for (char* p = line_; p && n < 20; ) {
    field[n++] = p;
    p = strchr(p, ',');
    if (p) *p++ = 0;
  }
  const char* type = strlen(field[0]) >= 6 ? field[0] + 3 : "";   // skip "$GN"
  if (!strcmp(type, "RMC") && n >= 9) {
    fix_.valid = field[2][0] == 'A';
    strncpy(fix_.utc, field[1], sizeof fix_.utc - 1);
    if (fix_.valid) {
      fix_.latitude = angle(field[3], field[4]);
      fix_.longitude = angle(field[5], field[6]);
      fix_.speedMps = strtof(field[7], nullptr) * 0.514444f;
      fix_.courseDeg = strtof(field[8], nullptr);
    }
  } else if (!strcmp(type, "GGA") && n >= 10) {
    fix_.satellites = atoi(field[7]);
    if (field[6][0] != '0') fix_.altitudeMsl = strtof(field[9], nullptr);
  }
}

extern "C" void USART1_IRQHandler() {
  const uint32_t status = GPS_UART->ISR;
  if (status & USART_ISR_RXNE) {
    const uint8_t byte = static_cast<uint8_t>(GPS_UART->RDR);
    const unsigned next = (head + 1) % kSize;
    if (next != tail) { ring[head] = byte; head = next; }
  }
  if (status & (USART_ISR_ORE | USART_ISR_FE | USART_ISR_NE))
    GPS_UART->ICR = USART_ICR_ORECF | USART_ICR_FECF | USART_ICR_NECF;
}
