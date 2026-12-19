#pragma once
#include <cstdint>
#include <string>
#include <vector>

#include <LovyanGFX.hpp>

#include "fd_icons.h"
#include "fd_layout.h"
#include "fd_model.h"

// The Frog Deck's screens, drawn with LovyanGFX onto any lgfx::LovyanGFX:
// the panel itself or a sprite. The device draws each part (status bar, one
// button, the toast) into a small sprite and pushes it, so nothing flickers;
// the host simulator (src/sim) draws whole screens into one sprite.
namespace fd {
namespace ui {

using Gfx = lgfx::LovyanGFX;

// ── Status bar ──────────────────────────────────────────────────────────────

struct BarModel {
  Tone wifi = Tone::Unknown;
  Tone server = Tone::Unknown;
  Tone app = Tone::Unknown;
  Tone vts = Tone::Unknown;
  bool live = false;
  std::string name;
  bool mods = false;
  int page = 0;
  int pages = 1;

  uint32_t key() const;
};

/** The 320 x 22 bar, drawn at (ox, oy). */
void drawBar(Gfx& g, int ox, int oy, const BarModel& bar);

// ── Buttons ─────────────────────────────────────────────────────────────────

enum class Look : uint8_t {
  Normal,
  Pressed,      // pressed down / a press in flight
  Armed,        // first tap of Go Live / End Stream ("Tap again"), pulse off
  ArmedBright,  // the same, pulse on
  Greyed,       // offline: the last deck, washed out
};

/** A key that changes whenever the button would look different. */
uint32_t buttonKey(const Button& button, const LitState& lit, Look look, int iconSize, int w, int h);

/** One w x h button at (ox, oy), its slot's background included. */
void drawButton(Gfx& g, int ox, int oy, int w, int h, int iconSize, const Button& button, const LitState& lit,
                Look look);

// ── Toast ───────────────────────────────────────────────────────────────────

/** Green (Good), amber (Warn) or red (Bad), up to 2 lines. */
void drawToast(Gfx& g, int ox, int oy, int w, int h, const std::string& text, Tone tone);

// ── Whole screens ───────────────────────────────────────────────────────────

/** Clears everything below the status bar. */
void clearBody(Gfx& g);

/**
 * A message in the body (below the status bar): an optional UI icon
 * ("wifi-off", "link-off", "lock", "grid", "wifi"), a title and a few lines.
 * `action` adds a button with that label at setupActionRect().
 */
void drawMessage(Gfx& g, const char* icon, const std::string& title, const std::string& body,
                 const std::string& action = "");

/** The boot screen: the frog, "Frog Deck", a line under it, then 1-2 small lines. */
void drawSplash(Gfx& g, const std::string& line, const std::string& small, const std::string& small2 = "");

/** Before the corner taps of the touch calibration. */
void drawCalibrationIntro(Gfx& g);

struct SetupModel {
  std::string apName;
  std::string apPassword;
  std::string qr;
  std::string note;      // e.g. "Saved Wi-Fi: Home" or the last problem
  bool canCancel = false;
};

/** The setup (captive portal) screen; Cancel is at setupCancelRect(). */
void drawSetup(Gfx& g, const SetupModel& model);
Rect setupCancelRect();

/** A wireless update on its way: the whole screen, then only the bar as it fills. */
void drawUpdate(Gfx& g, const std::string& version, int percent);
/** Moves the bar on from what drawUpdate drew; the percentage can only go up. */
void drawUpdateProgress(Gfx& g, int percent);

/** "Saved! Restarting…" and friends: a full-screen frog with two lines. */
void drawFullMessage(Gfx& g, const std::string& title, const std::string& body);

/** After a new screen type: does it look right? Keep is at keepScreenRect(). */
void drawKeepScreen(Gfx& g, const std::string& type);
void drawKeepScreenSeconds(Gfx& g, int seconds);
Rect keepScreenRect();

struct SettingsModel {
  std::string name;
  std::string kind;
  std::string channel;
  std::string firmware;
  std::string wifi;
  std::string link;
  std::string driver;
  /** The option (a SettingsItem) whose first tap is in, or -1: it says "Tap again". */
  int armed = -1;
  bool swapColors = false;
  bool flip = false;
  std::string update;        // the update button's label
  bool updateReady = false;  // a newer version can be installed
};

enum class SettingsItem : uint8_t { Update, ScreenType, SwapColors, Flip, Recalibrate, Setup, Back, Count };

void drawSettings(Gfx& g, const SettingsModel& model);
/** Only the update button (its label changes while Settings is open). */
void drawSettingsUpdate(Gfx& g, const std::string& label, bool ready);
Rect settingsItemRect(SettingsItem item);

// ── Pieces ──────────────────────────────────────────────────────────────────

/** Blends an alpha mask's `ink` over a solid `background` at (x, y). */
void drawMask(Gfx& g, const IconMask* mask, int x, int y, uint32_t ink, uint32_t background);

/** The Frog Deck's frog, centred at (cx, cy), `size` px wide. */
void drawFrog(Gfx& g, int cx, int cy, int size);

uint32_t toneColor(Tone tone);

/** FNV-1a, for change keys. */
uint32_t hash(uint32_t seed, const std::string& text);
uint32_t hash(uint32_t seed, uint32_t value);

}  // namespace ui
}  // namespace fd
