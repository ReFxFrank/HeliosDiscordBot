#pragma once
#include <cstdint>

// Colours are RGB888 in a uint32_t (0xRRGGBB) everywhere in the firmware;
// LovyanGFX converts them for the panel. (A plain uint32_t is what LovyanGFX
// reads as RGB888, so keep colour variables typed uint32_t.)
namespace fd {

namespace palette {
// From apps/web/components/twitch/deck/deck.css (FROG-DECK-DEVICE-API.md §6).
constexpr uint32_t background = 0xfbf3e4;
constexpr uint32_t surface = 0xfffaf0;
constexpr uint32_t outline = 0x4a2c24;
constexpr uint32_t text = 0x2b1a15;
constexpr uint32_t muted = 0x7a5a4c;
constexpr uint32_t ringGreen = 0x3f6b36;
constexpr uint32_t ringRed = 0xc0392b;
constexpr uint32_t dotGood = 0x4f9a3f;
constexpr uint32_t dotWarn = 0xe0a32e;
constexpr uint32_t dotBad = 0xc0392b;
constexpr uint32_t dotUnknown = 0xc9b79a;
// The armed (first tap of Go Live / End Stream) button.
constexpr uint32_t armedFace = 0xfbd0c6;
constexpr uint32_t armedEdge = 0xd9867a;
constexpr uint32_t armedRingSoft = 0xeaa093;
// Frog greens for the setup screens and the "Mods' deck" badge.
constexpr uint32_t frog = 0x7fb069;
constexpr uint32_t frogDark = 0x3f6b36;
constexpr uint32_t frogLight = 0xa9cf8f;
constexpr uint32_t blush = 0xf4b9c4;
constexpr uint32_t white = 0xffffff;
// The deck's own "cream" swatch, used when a colour can't be read.
constexpr uint32_t creamFace = 0xfbf1de;
constexpr uint32_t creamEdge = 0xd8c29d;
constexpr uint32_t creamInk = 0x4a2c24;
}  // namespace palette

/** "#rrggbb" (either case) to 0xRRGGBB; false when it isn't one. */
bool parseHexColor(const char* text, uint32_t& out);

/** a + (b - a) * alpha / 255, per channel. */
uint32_t blend(uint32_t a, uint32_t b, uint8_t alpha);

/** A washed-out grey version, for a deck drawn while offline. */
uint32_t greyed(uint32_t color);

/** Relative brightness 0..255 (for choosing readable text). */
uint8_t luminance(uint32_t color);

}  // namespace fd
