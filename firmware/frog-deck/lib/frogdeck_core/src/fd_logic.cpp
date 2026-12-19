#include "fd_logic.h"

#include <cstdlib>

namespace fd {

uint32_t Backoff::fail() {
  failures_++;
  if (current_ == 0) {
    current_ = timing::backoffMinMs;
  } else {
    current_ = current_ * 2;
    if (current_ > timing::backoffMaxMs) current_ = timing::backoffMaxMs;
  }
  return current_;
}

void Backoff::reset() {
  failures_ = 0;
  current_ = 0;
}

void PendingPresses::add(const std::string& pressId, uint32_t now) {
  for (auto& entry : entries_) {
    if (entry.id == pressId) {
      entry.at = now;
      return;
    }
  }
  if (entries_.size() >= 8) entries_.erase(entries_.begin());
  entries_.push_back(Entry{pressId, now});
}

bool PendingPresses::take(const std::string& pressId) {
  for (auto it = entries_.begin(); it != entries_.end(); ++it) {
    if (it->id == pressId) {
      entries_.erase(it);
      return true;
    }
  }
  return false;
}

void PendingPresses::expire(uint32_t now) {
  for (auto it = entries_.begin(); it != entries_.end();) {
    if (now - it->at >= timing::answerWaitMs) it = entries_.erase(it);
    else ++it;
  }
}

std::vector<std::string> PendingPresses::ids() const {
  std::vector<std::string> out;
  out.reserve(entries_.size());
  for (const auto& entry : entries_) out.push_back(entry.id);
  return out;
}

TapAction Armer::tap(int buttonIndex, bool needsConfirm, uint32_t now) {
  const int current = armed(now);
  if (!needsConfirm) {
    armed_ = -1;
    return TapAction::Press;
  }
  if (current == buttonIndex) {
    armed_ = -1;
    return TapAction::PressConfirm;
  }
  arm(buttonIndex, now);
  return TapAction::Arm;
}

void Armer::arm(int buttonIndex, uint32_t now) {
  armed_ = buttonIndex;
  since_ = now;
}

int Armer::armed(uint32_t now) {
  if (armed_ >= 0 && now - since_ >= timing::armMs) armed_ = -1;
  return armed_;
}

bool WifiJoin::failed(int reason) {
  if (reason == 0 || reason == 8) return false;  // 8 ASSOC_LEAVE: we disconnected ourselves
  if (failures_ < 100) failures_++;
  switch (reason) {
    case 2:    // AUTH_EXPIRE
    case 15:   // 4WAY_HANDSHAKE_TIMEOUT
    case 202:  // AUTH_FAIL
    case 204:  // HANDSHAKE_TIMEOUT
      if (auth_ < 100) auth_++;
      notFound_ = 0;
      break;
    case 201:  // NO_AP_FOUND
    case 210:  // NO_AP_FOUND_W_COMPATIBLE_SECURITY
    case 211:  // NO_AP_FOUND_IN_AUTHMODE_THRESHOLD
    case 212:  // NO_AP_FOUND_IN_RSSI_THRESHOLD
      if (notFound_ < 100) notFound_++;
      auth_ = 0;
      break;
    default:
      auth_ = 0;
      notFound_ = 0;
  }
  return true;
}

void WifiJoin::joined() {
  failures_ = 0;
  auth_ = 0;
  notFound_ = 0;
}

WifiProblem WifiJoin::problem() const {
  if (auth_ >= 4) return WifiProblem::Password;
  if (notFound_ >= 2) return WifiProblem::NotFound;
  return failures_ > 0 ? WifiProblem::Other : WifiProblem::None;
}

uint32_t WifiJoin::retryMs() const {
  if (failures_ <= 4) return 1500;
  uint32_t wait = timing::backoffMinMs;
  for (int i = 5; i < failures_ && wait < timing::backoffMaxMs; i++) wait *= 2;
  return wait < timing::backoffMaxMs ? wait : timing::backoffMaxMs;
}

uint32_t retryAfterMs(const char* header) {
  if (!header || !*header) return 10000;
  char* end = nullptr;
  const long seconds = std::strtol(header, &end, 10);
  if (end == header || seconds <= 0) return 10000;
  if (seconds > 600) return 600000;
  return static_cast<uint32_t>(seconds) * 1000;
}

std::string apName(const uint8_t mac[6]) {
  static const char* hex = "0123456789ABCDEF";
  std::string name = "FrogDeck-";
  for (int i = 4; i < 6; i++) {
    name.push_back(hex[mac[i] >> 4]);
    name.push_back(hex[mac[i] & 0x0f]);
  }
  return name;
}

std::string apPassword(uint32_t (*random32)()) {
  // No 0/o, 1/l/i: it's read off a small screen and typed on a phone.
  static const char* chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const uint32_t count = 31;
  std::string out;
  for (int i = 0; i < 8; i++) out.push_back(chars[random32() % count]);
  return out;
}

static std::string qrEscape(const std::string& text) {
  std::string out;
  for (char c : text) {
    if (c == '\\' || c == ';' || c == ',' || c == ':' || c == '"') out.push_back('\\');
    out.push_back(c);
  }
  return out;
}

std::string wifiQr(const std::string& ssid, const std::string& password) {
  return "WIFI:T:WPA;S:" + qrEscape(ssid) + ";P:" + qrEscape(password) + ";;";
}

bool leftTap(int x0, int y0, int x, int y) { return std::abs(x - x0) > 15 || std::abs(y - y0) > 15; }

bool isPress(bool moved, int readings, uint32_t heldMs) {
  return !moved && readings >= 2 && heldMs >= timing::pressMinMs;
}

int swipeDirection(int x0, int y0, int x1, int y1) {
  const int dx = x1 - x0;
  const int dy = std::abs(y1 - y0);
  if (std::abs(dx) < 45 || dy > 45 || dy * 2 > std::abs(dx)) return 0;
  return dx < 0 ? 1 : -1;
}

const char* signalWords(int rssi) {
  if (rssi == 0) return "no signal";
  if (rssi >= -60) return "strong";
  if (rssi >= -70) return "good";
  if (rssi >= -80) return "weak";
  return "very weak";
}

}  // namespace fd
