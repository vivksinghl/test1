#pragma once
// Interrupt-driven debug console on USART2, so printing never stalls the control loop.
namespace console {
void init();
void printf(const char* format, ...) __attribute__((format(printf, 1, 2)));
void flush();
const char* buildId();    // first 12 hex digits of this ELF's GNU build ID
}
