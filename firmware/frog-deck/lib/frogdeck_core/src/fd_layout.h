#pragma once
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

// Screen geometry: landscape 320 x 240, a 22 px status bar, then the button
// grid: min(columns, 4) columns x 3 rows per page (API §6 "Screen").
namespace fd {

constexpr int kScreenW = 320;
constexpr int kScreenH = 240;
constexpr int kBarH = 22;
constexpr int kGridTop = kBarH + 3;
constexpr int kGridMargin = 4;
constexpr int kGridGap = 5;
constexpr int kRows = 3;
constexpr int kMaxGridColumns = 4;
/** The toast: a strip over the bottom of the grid (or its top, see toastRect). */
constexpr int kToastH = 46;

struct Rect {
  int x = 0;
  int y = 0;
  int w = 0;
  int h = 0;
  bool contains(int px, int py) const { return px >= x && py >= y && px < x + w && py < y + h; }
  bool intersects(const Rect& o) const { return x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h; }
};

struct Grid {
  int columns = 4;
  int rows = kRows;
  int perPage = 12;
  int pages = 1;
  int buttonW = 0;
  int buttonH = 0;
};

/** The grid for a deck with `deckColumns` (3..6) and `buttonCount` buttons. */
Grid gridFor(int deckColumns, int buttonCount);
/** Where slot `slot` (0..perPage-1) of a page sits on screen. */
Rect slotRect(const Grid& grid, int slot);
/** The slot under (x, y), or -1. Taps in the gaps count for the nearest button. */
int slotAt(const Grid& grid, int x, int y);
int pageOf(const Grid& grid, int buttonIndex);
/** The button index in a page's slot, or -1 when the slot is empty. */
int indexAt(const Grid& grid, int page, int slot, int buttonCount);
/**
 * Where the toast goes: over the bottom of the grid, or over its top when
 * `top` (so it never hides an armed bottom-row button). It never covers the
 * status bar. A tap on a shown toast only closes it.
 */
Rect toastRect(bool top = false);
/** Whether a toast at the bottom would cover this slot of a page. */
bool toastCovers(const Grid& grid, int slot);

// ── Status bar hit areas ────────────────────────────────────────────────────

/** The gear (top-right): hold 5 s for Settings. Wider when there are no page arrows beside it. */
Rect gearRect(bool pageArrows = true);
/** Where the finger may wander while it holds the gear (a resistive screen jitters, most in the corners). */
Rect gearHoldRect();
/** "Set up Wi-Fi & link" on the screens that say the link or the Wi-Fi is wrong. */
Rect setupActionRect();
/** Page arrows in the status bar, when there's more than one page. */
Rect pagePrevRect();
Rect pageNextRect();
/**
 * What counts as a tap on an arrow: the arrow, its half of the "1/3", and a
 * strip over the top of the first button row. A near miss has to turn the
 * page, because pressing the button below would do something on stream.
 */
Rect pagePrevTouch();
Rect pageNextTouch();
/** The same strip under the gear, for when there are page arrows beside it. */
Rect gearTouch(bool pageArrows);

// ── Inside a button ─────────────────────────────────────────────────────────

/** How a button's content is placed (coordinates relative to the button). */
struct ButtonLayout {
  int iconSize = 0;  // 0: no icon
  int iconX = 0;
  int iconY = 0;
  bool badge = false;
  Rect badgeRect;
  std::vector<std::string> lines;  // the label, 1-2 lines
  int firstLineY = 0;              // the middle of the first line
  int lineH = 0;
};

using MeasureText = std::function<int(const std::string&)>;

struct ButtonMetrics {
  int lineH = 14;         // the label font's line height
  int badgeH = 13;        // the badge pill's height
  int badgeTextW = 0;     // the badge word's width
  int edgeBand = 4;       // the darker bottom edge
  int inset = 3;          // the ring margin + outline
};

/** The icon size for a grid of this many columns (24 or 30 px, both generated). */
int iconSizeFor(int columns);

/**
 * Lays out a w x h button: an optional badge pill at the top, the icon, then
 * the label in up to 2 lines. Drops to 1 line, then drops the icon, when it
 * doesn't fit.
 */
ButtonLayout layoutButton(int w, int h, int iconSize, const std::string& label, const std::string& badgeWord,
                          const ButtonMetrics& metrics, const MeasureText& measure);

/**
 * Word-wraps `text` to at most `maxLines` lines of `maxWidth`; a word longer
 * than a line is broken, and text that doesn't fit ends in "...".
 */
std::vector<std::string> wrapText(const std::string& text, int maxWidth, int maxLines, const MeasureText& measure);

/** `text` cut to fit `maxWidth`, ending in "..." when cut. */
std::string fitText(const std::string& text, int maxWidth, const MeasureText& measure);

}  // namespace fd
