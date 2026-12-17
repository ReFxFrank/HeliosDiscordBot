#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// The wire format of /api/deck-device/<key>/{hello,deck,status,press}
// (packages/shared/src/twitchDeckDevice.ts, docs/plans/FROG-DECK-DEVICE-API.md
// §5), parsed into small structs. Unknown response fields are ignored; text
// is kept printable ASCII (the fonts have nothing else).
namespace fd {

constexpr size_t kButtonsMax = 32;        // TWITCH_DECK_BUTTONS_MAX
constexpr size_t kLabelMax = 24;          // TWITCH_DECK_LABEL_MAX
constexpr size_t kNameMax = 24;           // TWITCH_DECK_DEVICE_NAME_MAX
constexpr size_t kMessageMax = 200;       // DECK_OBS_MESSAGE_MAX
constexpr size_t kPillTextMax = 40;
constexpr size_t kSceneMax = 100;         // DECK_OBS_NAME_MAX
constexpr size_t kPendingMax = 8;         // DECK_OBS_RESULTS_MAX
constexpr size_t kButtonIdMax = 40;
constexpr int kColumnsMin = 3;            // TWITCH_DECK_COLUMNS_MIN
constexpr int kColumnsMax = 6;            // TWITCH_DECK_COLUMNS_MAX

enum class DeviceKind : uint8_t { Streamer, Mods };
enum class Tone : uint8_t { Unknown, Good, Warn, Bad };
enum class App : uint8_t { None, Obs, Streamlabs };

/** A button's lit state (DECK_DEVICE_LIT); Other = a code this firmware doesn't know. */
enum class Lit : uint8_t { None, OnAir, Muted, Unmuted, Live, Offline, Shown, Hidden, Playing, Paused, Other };

struct Button {
  std::string id;
  std::string label;
  std::string icon;  // a TWITCH_DECK_ICONS key, or "" (emoji or none: label alone)
  uint32_t color = 0;
  uint32_t edge = 0;
  uint32_t ink = 0;
  bool confirm = false;
};

struct Deck {
  bool valid = false;
  std::string rev;
  std::string name;
  DeviceKind kind = DeviceKind::Streamer;
  int columns = 4;
  bool off = false;
  std::vector<Button> buttons;
};

struct LitState {
  Lit code = Lit::None;
  std::string word;  // the badge word to draw ("On air"), "" for None
};

struct Pill {
  Tone tone = Tone::Unknown;
  std::string text;
};

struct Answer {
  std::string pressId;
  bool ok = false;
  std::string message;
};

struct Status {
  bool valid = false;
  std::string rev;
  bool off = false;
  bool overlay = false;
  App app = App::None;
  bool connected = false;
  Pill obs;
  Pill vts;
  bool live = false;
  std::string scene;
  /** One entry per button id that has a state. */
  std::vector<std::pair<std::string, LitState>> lit;
  std::vector<Answer> answers;

  /** The lit state for a button id (Lit::None when it has none). */
  LitState litFor(const std::string& buttonId) const;
};

struct Hello {
  bool valid = false;
  std::string name;
  DeviceKind kind = DeviceKind::Streamer;
  std::string channel;  // "" when null
  uint32_t pollStatusMs = 2000;
  uint32_t pollDeckMs = 30000;
};

struct PressResult {
  bool valid = false;
  bool ok = false;
  std::string message;
  std::string pressId;
  bool warn = false;
  bool needsConfirm = false;
  std::string reason;
};

// ── Parsing (false = not a valid response; `out` is then left invalid) ─────

bool parseHello(const char* json, size_t length, Hello& out);
bool parseDeck(const char* json, size_t length, Deck& out);
bool parseStatus(const char* json, size_t length, Status& out);
bool parsePress(const char* json, size_t length, PressResult& out);
/** The `message` of a 400 / 429 body, or "" when there's none. */
std::string parseErrorMessage(const char* json, size_t length);

// ── Request bodies ──────────────────────────────────────────────────────────

std::string helloBody(const char* fw, const char* driver);
std::string statusBody(const std::vector<std::string>& pressIds);
std::string pressBody(const std::string& buttonId, bool confirm);

// ── Small helpers (also used by the UI) ─────────────────────────────────────

/** Printable ASCII only, whitespace collapsed, trimmed, cut to `max`. */
std::string asciiText(const char* text, size_t max);
bool isButtonId(const std::string& id);
bool isPressId(const std::string& id);
bool isRev(const std::string& rev);
Lit litFromCode(const char* code);
/** The badge word for a code; for Other, the code made readable ("cool_down" → "Cool down"). */
std::string litWord(Lit lit, const char* code);
/** Lit codes that light the button (a ring): DECK_DEVICE_LIT_ON. */
bool litOn(Lit lit);
/** Lit codes with the red ring: DECK_DEVICE_LIT_ALERT. */
bool litAlert(Lit lit);
Tone toneFromText(const char* tone);

}  // namespace fd
