#pragma once
#include <cstddef>
#include <cstdint>

// The deck's lucide icons (and a few for the firmware's own screens) as
// 8-bit alpha masks, generated at build time by tools/gen-icons.mjs into
// fd_icons.cpp. Draw by blending the button's ink over its face by alpha.
namespace fd {

struct IconMask {
  const char* key;
  uint8_t size;  // square, size x size
  const uint8_t* alpha;
};

extern const char* const kLucideVersion;
extern const size_t kDeckIconCount;

/** A deck icon (a TWITCH_DECK_ICONS key) at 24 or 30 px, or nullptr: draw the label alone. */
const IconMask* deckIcon(const char* key, int size);

/** One of the firmware's UI icons (settings, chevron-left/right, wifi-off, link-off, lock, grid, wifi, smartphone). */
const IconMask* uiIcon(const char* name, int size);

}  // namespace fd
