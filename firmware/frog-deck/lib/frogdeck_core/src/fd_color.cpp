#include "fd_color.h"

namespace fd {

static int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

bool parseHexColor(const char* text, uint32_t& out) {
  if (!text || text[0] != '#') return false;
  uint32_t value = 0;
  for (int i = 1; i <= 6; i++) {
    const int digit = hexDigit(text[i]);
    if (digit < 0) return false;
    value = (value << 4) | static_cast<uint32_t>(digit);
  }
  if (text[7] != '\0') return false;
  out = value;
  return true;
}

uint32_t blend(uint32_t a, uint32_t b, uint8_t alpha) {
  uint32_t out = 0;
  for (int shift = 0; shift <= 16; shift += 8) {
    const int ca = static_cast<int>((a >> shift) & 0xff);
    const int cb = static_cast<int>((b >> shift) & 0xff);
    const int c = (ca * (255 - alpha) + cb * alpha + 127) / 255;
    out |= static_cast<uint32_t>(c & 0xff) << shift;
  }
  return out;
}

uint8_t luminance(uint32_t color) {
  const uint32_t r = (color >> 16) & 0xff;
  const uint32_t g = (color >> 8) & 0xff;
  const uint32_t b = color & 0xff;
  return static_cast<uint8_t>((r * 299 + g * 587 + b * 114) / 1000);
}

uint32_t greyed(uint32_t color) {
  const uint32_t l = luminance(color);
  const uint32_t grey = (l << 16) | (l << 8) | l;
  return blend(grey, palette::dotUnknown, 110);
}

}  // namespace fd
