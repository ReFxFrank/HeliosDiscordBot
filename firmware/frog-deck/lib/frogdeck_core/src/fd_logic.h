#pragma once
#include <cstdint>
#include <string>
#include <vector>

// Timing and small state machines from FROG-DECK-DEVICE-API.md §6
// (DECK_DEVICE_TIMING). Times are millis() values; all comparisons are
// wrap-safe (unsigned differences).
namespace fd {

namespace timing {
constexpr uint32_t statusMs = 2000;
constexpr uint32_t dimmedStatusMs = 10000;
constexpr uint32_t deckMs = 30000;
constexpr uint32_t armMs = 3000;
constexpr uint32_t answerWaitMs = 8000;
constexpr uint32_t dimAfterMs = 600000;
constexpr uint32_t backoffMinMs = 2000;
constexpr uint32_t backoffMaxMs = 60000;
constexpr uint32_t goneRetryMs = 60000;
constexpr uint32_t toastMs = 3000;
constexpr uint32_t longPressMs = 5000;
constexpr uint32_t connectTimeoutMs = 5000;
constexpr uint32_t responseTimeoutMs = 8000;
constexpr uint32_t pressTimeoutMs = 12000;
/** A resistive panel drops out in the middle of a swipe: shorter gaps than this aren't a lifted finger. */
constexpr uint32_t liftMs = 120;
/** No new button press for this long after a swipe, a page turn, or a tap that closed something. */
constexpr uint32_t pressGuardMs = 450;
/** A shorter touch is noise, not a press. */
constexpr uint32_t pressMinMs = 30;
}  // namespace timing

/** True once `now` has reached `deadline` (wrap-safe). */
inline bool reached(uint32_t now, uint32_t deadline) { return static_cast<int32_t>(now - deadline) >= 0; }

/** Failed requests back off 2 → 4 → 8 … 60 s; a success resets it. */
class Backoff {
 public:
  /** Records a failure; returns how long to wait before the next try. */
  uint32_t fail();
  void reset();
  int failures() const { return failures_; }
  uint32_t current() const { return current_; }

 private:
  int failures_ = 0;
  uint32_t current_ = 0;
};

/**
 * A wait of up to ~24 days (a 429's Retry-After, a failure's backoff). Unlike
 * a bare deadline compared with reached(), it can't go stale: a deadline
 * left alone for over 2^31 ms reads as "in the future" again, while a Hold
 * measures the time since it started and switches itself off once it's over.
 */
class Hold {
 public:
  void start(uint32_t now, uint32_t ms) {
    active_ = ms > 0;
    since_ = now;
    ms_ = ms;
  }
  void clear() { active_ = false; }
  /** True while the wait lasts; false (for good) once it's over. */
  bool holding(uint32_t now) {
    if (active_ && now - since_ >= ms_) active_ = false;
    return active_;
  }

 private:
  bool active_ = false;
  uint32_t since_ = 0;
  uint32_t ms_ = 0;
};

/** The press ids this device waits on for an overlay answer (max 8, 8 s each). */
class PendingPresses {
 public:
  void add(const std::string& pressId, uint32_t now);
  /** True when it was waiting on this id (and now isn't). */
  bool take(const std::string& pressId);
  /** Drops ids older than answerWaitMs. */
  void expire(uint32_t now);
  std::vector<std::string> ids() const;
  bool empty() const { return entries_.empty(); }
  size_t size() const { return entries_.size(); }

 private:
  struct Entry {
    std::string id;
    uint32_t at;
  };
  std::vector<Entry> entries_;
};

/** What a tap on a deck button should do. */
enum class TapAction : uint8_t {
  Press,          // send press {buttonId}
  Arm,            // first tap of a confirm button: arm it, send nothing
  PressConfirm,   // second tap within armMs: send press {buttonId, confirm: true}
};

/**
 * The arm-then-confirm second tap of Go Live / End Stream (API §6). One
 * button can be armed at a time; tapping anything else or 3 s passing
 * disarms it quietly.
 */
class Armer {
 public:
  TapAction tap(int buttonIndex, bool needsConfirm, uint32_t now);
  /** Arms a button (also when a press comes back with needsConfirm). */
  void arm(int buttonIndex, uint32_t now);
  void disarm() { armed_ = -1; }
  /** The armed button moved to `buttonIndex` (a new deck): it stays armed, same time left. */
  void moveTo(int buttonIndex) {
    if (armed_ >= 0) armed_ = buttonIndex;
  }
  /** The armed button, or -1 (disarms it when its time has run out). */
  int armed(uint32_t now);
  int armedIndex() const { return armed_; }

 private:
  int armed_ = -1;
  uint32_t since_ = 0;
};

/** Why the Wi-Fi can't be joined, once it's clear enough to say so. */
enum class WifiProblem : uint8_t { None, Password, NotFound, Other };

/**
 * Failed tries to join the Wi-Fi, by ESP-IDF's disconnect reason. A single
 * failure says little: the first try after a restart is often turned away
 * while the router still remembers the old connection, with the same reasons a
 * wrong password gives. So the first tries are repeated soon, and the
 * password is only blamed after several such failures in a row.
 */
class WifiJoin {
 public:
  /** Records a disconnect; false when it's only our own (nothing failed). */
  bool failed(int reason);
  void joined();
  WifiProblem problem() const;
  /** How long to wait before the next try. */
  uint32_t retryMs() const;

 private:
  int failures_ = 0;
  int auth_ = 0;      // in a row
  int notFound_ = 0;  // in a row
};

/** A Retry-After header in seconds (default 10, kept to 1..600). */
uint32_t retryAfterMs(const char* header);

/** "FrogDeck-" + the last 4 hex digits of the MAC, uppercase. */
std::string apName(const uint8_t mac[6]);

/** An 8-character setup Wi-Fi password with no look-alike characters. */
std::string apPassword(uint32_t (*random32)());

/** The Wi-Fi QR payload: WIFI:T:WPA;S:<ssid>;P:<pw>;; with \ ; , : " escaped. */
std::string wifiQr(const std::string& ssid, const std::string& password);

/** The finger went too far from where it landed for a tap. */
bool leftTap(int x0, int y0, int x, int y);
/** A finished touch that counts as pressing the button under it. */
bool isPress(bool moved, int readings, uint32_t heldMs);

/** -1 for a swipe to the previous page, 1 for the next one, 0 when it isn't a swipe. */
int swipeDirection(int x0, int y0, int x1, int y1);

/** The settings screen's Wi-Fi signal words for an RSSI in dBm. */
const char* signalWords(int rssi);

}  // namespace fd
