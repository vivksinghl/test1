#include "console.h"
#include "board.h"
#include <cstdarg>
#include <cstdio>

namespace {
// Single producer (main loop), single consumer (USART2 interrupt).
constexpr unsigned kSize = 2048;   // power of two
char ring[kSize];
volatile unsigned head = 0, tail = 0;
}

extern "C" const uint8_t g_build_id_note[];   // placed by the linker script

namespace console {
void init() { head = tail = 0; }

const char* buildId() {
  static char text[13];
  // ELF note: 12-byte header, then "GNU\0", then the 20-byte SHA-1.
  for (int i = 0; i < 6; i++) snprintf(text + 2 * i, 3, "%02x", g_build_id_note[16 + i]);
  return text;
}

void printf(const char* format, ...) {
  char line[256];
  va_list args;
  va_start(args, format);
  int n = vsnprintf(line, sizeof line, format, args);
  va_end(args);
  if (n > static_cast<int>(sizeof line) - 1) n = sizeof line - 1;
  for (int i = 0; i < n; i++) {
    unsigned next = (head + 1) % kSize;
    while (next == tail) { }        // full: wait for the interrupt to drain it
    ring[head] = line[i];
    head = next;
    SET_BIT(DEBUG_UART->CR1, USART_CR1_TXEIE);
  }
}

void flush() {
  while (head != tail) { }
  while (!(DEBUG_UART->ISR & USART_ISR_TC)) { }
}
}  // namespace console

extern "C" void USART2_IRQHandler() {
  if ((DEBUG_UART->CR1 & USART_CR1_TXEIE) && (DEBUG_UART->ISR & USART_ISR_TXE)) {
    if (head == tail) {
      CLEAR_BIT(DEBUG_UART->CR1, USART_CR1_TXEIE);
    } else {
      DEBUG_UART->TDR = static_cast<uint8_t>(ring[tail]);
      tail = (tail + 1) % kSize;
    }
  }
  if (DEBUG_UART->ISR & USART_ISR_ORE) DEBUG_UART->ICR = USART_ICR_ORECF;
}
