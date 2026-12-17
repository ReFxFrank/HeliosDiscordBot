// Frog Deck firmware: the channel's Frog Deck on an ESP32 "Cheap Yellow
// Display". The UI runs in the Arduino loop (core 1); net.cpp polls the
// server in its own task (core 0). See README.md and
// docs/plans/FROG-DECK-DEVICE-API.md.
#include <Arduino.h>
#include <WiFi.h>

#include <algorithm>
#include <cstring>
#include <string>
#include <vector>

#include "board.h"
#include "fd_color.h"
#include "fd_layout.h"
#include "fd_link.h"
#include "fd_logic.h"
#include "fd_model.h"
#include "fd_ui.h"
#include "fd_version.h"
#include "net.h"
#include "portal.h"
#include "store.h"

#ifndef FD_ALLOW_HTTP
#define FD_ALLOW_HTTP 0
#endif

namespace {

using fd::Tone;
namespace ui = fd::ui;
namespace timing = fd::timing;

constexpr uint8_t kBrightness = 200;
constexpr uint8_t kDimBrightness = 10;
constexpr uint32_t kSettingsIdleMs = 60000;
constexpr uint32_t kBootWindowMs = 1800;
constexpr uint32_t kBootHoldMs = 300;        // BOOT held this long in the window: setup
constexpr uint32_t kRecalibrateHoldMs = 1500;  // a finger held this long on the splash: touch setup

board::Display display;
lgfx::LGFX_Sprite barSprite(&display);
lgfx::LGFX_Sprite buttonSprite(&display);

store::Settings settings;
fd::Link deviceLink;

enum class Screen : uint8_t { Deck, Settings };
Screen screen = Screen::Deck;

// ── Wi-Fi ───────────────────────────────────────────────────────────────────

volatile uint8_t disconnectReason = 0;
bool wifiUp = false;
bool wifiEverUp = false;
uint32_t nextWifiTry = 0;
fd::Backoff wifiBackoff;

enum class WifiProblem : uint8_t { None, Password, NotFound, Other };

WifiProblem wifiProblem() {
  switch (disconnectReason) {
    case 0: return WifiProblem::None;
    case 2:    // AUTH_EXPIRE
    case 15:   // 4WAY_HANDSHAKE_TIMEOUT
    case 202:  // AUTH_FAIL
    case 204:  // HANDSHAKE_TIMEOUT
      return WifiProblem::Password;
    case 201:  // NO_AP_FOUND
    case 210:  // NO_AP_FOUND_W_COMPATIBLE_SECURITY
    case 211:  // NO_AP_FOUND_IN_AUTHMODE_THRESHOLD
    case 212:  // NO_AP_FOUND_IN_RSSI_THRESHOLD
      return WifiProblem::NotFound;
    default: return WifiProblem::Other;
  }
}

void wifiBegin() {
  WiFi.disconnect(false, false);
  WiFi.begin(settings.ssid.c_str(), settings.pass.empty() ? nullptr : settings.pass.c_str());
}

void startWifi() {
  uint8_t mac[6] = {0};
  WiFi.macAddress(mac);
  std::string host = fd::apName(mac);
  std::transform(host.begin(), host.end(), host.begin(), [](char c) { return static_cast<char>(tolower(c)); });
  WiFi.onEvent([](arduino_event_id_t event, arduino_event_info_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) disconnectReason = info.wifi_sta_disconnected.reason;
    if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) disconnectReason = 0;
  });
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(host.c_str());
  WiFi.setAutoReconnect(false);  // reconnects below, with backoff
  WiFi.setSleep(false);          // snappier, and it's on a wall charger
  wifiBegin();
  nextWifiTry = millis() + 15000;
}

void updateWifi(uint32_t now) {
  const bool up = WiFi.status() == WL_CONNECTED;
  if (up && !wifiUp) {
    wifiBackoff.reset();
    wifiEverUp = true;
    Serial.printf("[wifi] connected, %d dBm\n", WiFi.RSSI());
  }
  if (!up && wifiUp) {
    nextWifiTry = now + 3000;
    Serial.println("[wifi] lost");
  }
  wifiUp = up;
  if (!up && fd::reached(now, nextWifiTry)) {
    // Each try gets ~12 s to join, then waits 2, 4, 8 … 60 s more.
    wifiBegin();
    nextWifiTry = now + 12000 + wifiBackoff.fail();
  }
}

// ── State shown on the deck screen ──────────────────────────────────────────

net::View view;
int page = 0;
fd::Armer armer;
std::vector<std::string> inFlight;

uint32_t barKey = 0;
uint32_t bodyKey = 0;
std::vector<uint32_t> slotKeys;
bool forceFull = true;

std::string toastText;
Tone toastTone = Tone::Good;
uint32_t toastUntil = 0;
bool toastShown = false;
bool toastDirty = false;
bool toastTop = false;  // over the top of the grid, so it doesn't hide an armed bottom-row button

uint32_t lastTouch = 0;
bool dimmed = false;
uint32_t settingsSince = 0;

struct TouchState {
  enum class Target : uint8_t { None, Slot, Gear, Prev, Next, Item };
  bool down = false;
  bool swallow = false;
  bool moved = false;
  bool fired = false;
  int x0 = 0;
  int y0 = 0;
  int x = 0;
  int y = 0;
  uint32_t t0 = 0;
  uint32_t lastSeen = 0;
  Target target = Target::None;
  int index = -1;
  std::string buttonId;  // Target::Slot: the button touched (indexes move when a new deck arrives)
};
TouchState touch;

bool isInFlight(const std::string& id) { return std::find(inFlight.begin(), inFlight.end(), id) != inFlight.end(); }

fd::Grid currentGrid() { return fd::gridFor(view.deck.columns, static_cast<int>(view.deck.buttons.size())); }

bool gridMode() {
  return !view.linkGone && view.deck.valid && !view.deck.off && !view.deck.buttons.empty();
}

/** The deck index of the button with this id, or -1. */
int indexOfId(const std::string& id) {
  if (id.empty()) return -1;
  for (size_t i = 0; i < view.deck.buttons.size(); i++)
    if (view.deck.buttons[i].id == id) return static_cast<int>(i);
  return -1;
}

fd::Rect toastArea() { return fd::toastRect(toastTop); }

void hideToast();

/**
 * Puts the toast where it doesn't hide the armed button: at the top of the
 * grid while an armed button on this page sits under the bottom strip.
 */
void placeToast(uint32_t now) {
  bool top = false;
  const int armed = armer.armed(now);
  if (armed >= 0 && gridMode()) {
    const fd::Grid grid = currentGrid();
    if (fd::pageOf(grid, armed) == page) top = fd::toastCovers(grid, armed - page * grid.perPage);
  }
  if (top == toastTop) return;
  if (toastShown) {
    hideToast();  // clears it where it was; drawn again at the new place
    toastShown = true;
    toastDirty = true;
  }
  toastTop = top;
}

void showToast(const std::string& text, Tone tone) {
  if (text.empty()) return;
  const uint32_t now = millis();
  toastText = text;
  toastTone = tone;
  toastUntil = now + timing::toastMs + (text.size() > 60 ? 1500 : 0);
  toastShown = true;
  toastDirty = true;
  placeToast(now);
}

std::string deviceName() {
  if (view.deck.valid) return view.deck.name;
  if (view.hello.valid) return view.hello.name;
  return "Frog Deck";
}

bool isMods() {
  if (view.deck.valid) return view.deck.kind == fd::DeviceKind::Mods;
  return view.hello.valid && view.hello.kind == fd::DeviceKind::Mods;
}

ui::BarModel barModel(uint32_t now) {
  ui::BarModel bar;
  bar.wifi = wifiUp ? Tone::Good : wifiEverUp ? Tone::Bad : wifiProblem() == WifiProblem::None ? Tone::Warn : Tone::Bad;
  bar.server = wifiUp ? view.server : Tone::Unknown;
  const bool fresh = wifiUp && view.status.valid && view.server != Tone::Bad;
  bar.app = fresh ? view.status.obs.tone : Tone::Unknown;
  bar.vts = fresh ? view.status.vts.tone : Tone::Unknown;
  bar.live = fresh && view.status.live;
  bar.name = deviceName();
  bar.mods = isMods();
  if (gridMode()) {
    const fd::Grid grid = currentGrid();
    bar.page = page;
    bar.pages = grid.pages;
  }
  if (touch.down && !touch.swallow && !touch.fired && touch.target == TouchState::Target::Gear) {
    bar.gearHold = static_cast<float>(now - touch.t0) / static_cast<float>(timing::longPressMs);
  }
  return bar;
}

struct Message {
  const char* icon = nullptr;
  std::string title;
  std::string body;
};

Message bodyMessage() {
  Message m;
  const std::string hold = "Hold the gear for 5 s, then tap Set up Wi-Fi & link.";
  if (view.linkGone) {
    m.icon = "link-off";
    m.title = "This deck's link doesn't work any more.";
    m.body = hold;
  } else if (!view.deck.valid) {
    if (!wifiUp) {
      const WifiProblem problem = wifiProblem();
      if (problem == WifiProblem::Password) {
        m.icon = "wifi-off";
        m.title = "Can't join \"" + settings.ssid + "\"";
        m.body = "Wrong Wi-Fi password? " + hold + " Still trying...";
      } else if (problem == WifiProblem::NotFound) {
        m.icon = "wifi-off";
        m.title = "Can't find \"" + settings.ssid + "\"";
        m.body = "Is the router on and in range? (2.4 GHz only.) " + hold;
      } else {
        m.icon = "wifi";
        m.title = "Joining \"" + settings.ssid + "\"...";
        m.body = problem == WifiProblem::Other ? "Still trying." : "";
      }
    } else if (view.server == Tone::Bad) {
      m.icon = "wifi";
      m.title = "Can't reach the server";
      m.body = "Still trying. Check that the internet works.";
    } else {
      m.icon = "grid";
      m.title = "Loading your deck...";
    }
  } else if (view.deck.off) {
    m.icon = "lock";
    m.title = "The mods' deck is switched off.";
    m.body = "The streamer can switch it on from the Frog Deck page on the dashboard.";
  } else {
    m.icon = "grid";
    m.title = "No buttons yet.";
    m.body = isMods() ? "None of the deck's buttons are marked \"Mods can press\"."
                      : "Add some on the Frog Deck page of the dashboard.";
  }
  return m;
}

ui::Look lookFor(int index, const fd::Button& button, uint32_t now) {
  if (!wifiUp) return ui::Look::Greyed;
  if (armer.armed(now) == index) return (now / 300) % 2 == 0 ? ui::Look::ArmedBright : ui::Look::Armed;
  const bool fingerOn = touch.down && !touch.swallow && !touch.moved && touch.target == TouchState::Target::Slot &&
                        touch.index == index;
  if (fingerOn || isInFlight(button.id)) return ui::Look::Pressed;
  return ui::Look::Normal;
}

void drawToastNow() {
  const fd::Rect r = toastArea();
  ui::drawToast(display, r.x, r.y, r.w, r.h, toastText, toastTone);
  toastDirty = false;
}

void hideToast() {
  const fd::Rect r = toastArea();
  display.fillRect(r.x, r.y, r.w, r.h, fd::palette::background);
  toastShown = false;
  if (gridMode()) {
    const fd::Grid grid = currentGrid();
    for (int slot = 0; slot < static_cast<int>(slotKeys.size()); slot++)
      if (fd::slotRect(grid, slot).intersects(r)) slotKeys[static_cast<size_t>(slot)] = 0;
  } else {
    bodyKey = 0;
  }
}

void renderDeck(uint32_t now) {
  const ui::BarModel bar = barModel(now);
  const uint32_t key = bar.key();
  if (forceFull || key != barKey) {
    if (barSprite.getBuffer()) {
      ui::drawBar(barSprite, 0, 0, bar);
      barSprite.pushSprite(0, 0);
    } else {
      ui::drawBar(display, 0, 0, bar);  // no memory for the sprite: draw straight to the screen
    }
    barKey = key;
  }

  if (!gridMode()) {
    const Message m = bodyMessage();
    const uint32_t k = ui::hash(ui::hash(ui::hash(1, m.icon ? m.icon : ""), m.title), m.body);
    if (forceFull || k != bodyKey) {
      ui::drawMessage(display, m.icon, m.title, m.body);
      bodyKey = k;
      slotKeys.clear();
      if (toastShown) toastDirty = true;
    }
  } else {
    const fd::Grid grid = currentGrid();
    if (page >= grid.pages) page = grid.pages - 1;
    if (page < 0) page = 0;
    const uint32_t layoutKey = ui::hash(2, static_cast<uint32_t>(grid.columns) << 16 | static_cast<uint32_t>(page));
    if (forceFull || layoutKey != bodyKey || slotKeys.size() != static_cast<size_t>(grid.perPage)) {
      ui::clearBody(display);
      bodyKey = layoutKey;
      slotKeys.assign(static_cast<size_t>(grid.perPage), 0);
      if (toastShown) toastDirty = true;
    }
    if (buttonSprite.width() != grid.buttonW || buttonSprite.height() != grid.buttonH) {
      buttonSprite.deleteSprite();
      buttonSprite.createSprite(grid.buttonW, grid.buttonH);
    }
    const int iconSize = fd::iconSizeFor(grid.columns);
    const fd::Rect toastRect = toastArea();
    const int count = static_cast<int>(view.deck.buttons.size());
    for (int slot = 0; slot < grid.perPage; slot++) {
      const fd::Rect r = fd::slotRect(grid, slot);
      const int index = fd::indexAt(grid, page, slot, count);
      uint32_t k = 1;
      if (index >= 0) {
        const fd::Button& button = view.deck.buttons[static_cast<size_t>(index)];
        const fd::LitState lit = view.status.valid ? view.status.litFor(button.id) : fd::LitState{};
        const ui::Look look = lookFor(index, button, now);
        k = ui::buttonKey(button, lit, look, iconSize, r.w, r.h);
        if (k == slotKeys[static_cast<size_t>(slot)]) continue;
        if (buttonSprite.getBuffer()) {
          ui::drawButton(buttonSprite, 0, 0, r.w, r.h, iconSize, button, lit, look);
          buttonSprite.pushSprite(r.x, r.y);
        } else {
          ui::drawButton(display, r.x, r.y, r.w, r.h, iconSize, button, lit, look);
        }
      } else {
        if (k == slotKeys[static_cast<size_t>(slot)]) continue;
        display.fillRect(r.x, r.y, r.w, r.h, fd::palette::background);
      }
      slotKeys[static_cast<size_t>(slot)] = k;
      if (toastShown && r.intersects(toastRect)) toastDirty = true;
    }
  }

  if (toastShown && fd::reached(now, toastUntil)) {
    hideToast();
  } else if (toastShown && toastDirty) {
    drawToastNow();
  }
  forceFull = false;
}

// ── Settings ────────────────────────────────────────────────────────────────

void drawSettingsScreen() {
  ui::SettingsModel model;
  model.name = deviceName();
  model.kind = view.hello.valid || view.deck.valid ? (isMods() ? "mods' deck" : "streamer") : "";
  model.channel = view.hello.channel;
  model.firmware = FW_VERSION;
  model.wifi = settings.ssid + (wifiUp ? std::string(", ") + fd::signalWords(WiFi.RSSI()) : ", not connected");
  model.link = fd::maskLink(deviceLink);
  model.driver = board::driverLabel(settings.driver);
  model.swapColors = settings.swapRedBlue;
  model.flip = settings.flip;
  ui::drawSettings(display, model);
}

void openSettings() {
  screen = Screen::Settings;
  settingsSince = millis();
  armer.disarm();
  drawSettingsScreen();
}

void closeSettings() {
  screen = Screen::Deck;
  forceFull = true;
  toastShown = false;
}

[[noreturn]] void restartWith(const std::string& title) {
  ui::drawFullMessage(display, title, "Restarting...");
  delay(900);
  ESP.restart();
  for (;;) delay(1000);
}

void calibrate() {
  ui::drawCalibrationIntro(display);
  delay(600);
  // A finger still down (it asked for this from the splash) would be taken
  // for the first corner tap: wait for it to lift (raw, so a bad old
  // calibration doesn't matter).
  uint16_t rawX = 0;
  uint16_t rawY = 0;
  const uint32_t waitStart = millis();
  uint32_t lastDown = millis();
  while (millis() - lastDown < 250 && millis() - waitStart < 15000) {
    if (display.getTouchRaw(&rawX, &rawY) > 0) lastDown = millis();
    delay(10);
  }
  uint16_t calibration[8] = {0};
  display.calibrateTouch(calibration, static_cast<uint32_t>(fd::palette::outline),
                         static_cast<uint32_t>(fd::palette::background), 15);
  store::saveCalibration(calibration);
  std::memcpy(settings.calibration, calibration, sizeof(calibration));
  settings.hasCalibration = true;
}

void settingsAction(ui::SettingsItem item) {
  switch (item) {
    case ui::SettingsItem::ScreenType: {
      const board::Driver next = board::nextDriver(settings.driver);
      store::saveDriver(next);
      restartWith(std::string("Screen type: ") + board::driverLabel(next));
    }
    case ui::SettingsItem::SwapColors:
      store::saveSwapRedBlue(!settings.swapRedBlue);
      restartWith(settings.swapRedBlue ? "Red/blue swap off" : "Red/blue swap on");
    case ui::SettingsItem::Flip:
      store::saveFlip(!settings.flip);
      restartWith("Flipping the screen");
    case ui::SettingsItem::Recalibrate:
      calibrate();
      // The corner taps can take a while: Settings stays open for its full minute after them.
      lastTouch = settingsSince = millis();
      drawSettingsScreen();
      return;
    case ui::SettingsItem::Setup:
      portal::run(display, settings, "");
    case ui::SettingsItem::Back:
    case ui::SettingsItem::Count:
      closeSettings();
      return;
  }
}

// ── Touch ───────────────────────────────────────────────────────────────────

void setDimmed(bool on) {
  if (dimmed == on) return;
  dimmed = on;
  display.setBrightness(on ? kDimBrightness : kBrightness);
  net::setDimmed(on);
  if (!on) net::pollNow();
}

void changePage(int delta) {
  const fd::Grid grid = currentGrid();
  const int next = std::max(0, std::min(grid.pages - 1, page + delta));
  if (next == page) return;
  page = next;
  armer.disarm();
}

void tapButton(int index, uint32_t now) {
  if (index < 0 || index >= static_cast<int>(view.deck.buttons.size())) return;
  const fd::Button& button = view.deck.buttons[static_cast<size_t>(index)];
  if (!wifiUp) {
    showToast("No Wi-Fi right now. Try again in a moment.", Tone::Bad);
    return;
  }
  if (isInFlight(button.id)) return;
  switch (armer.tap(index, button.confirm, now)) {
    case fd::TapAction::Arm:
      placeToast(now);  // a toast mustn't hide the "Tap again"
      return;           // the second tap within 3 s sends it
    case fd::TapAction::Press:
      inFlight.push_back(button.id);
      net::press(button.id, false);
      return;
    case fd::TapAction::PressConfirm:
      inFlight.push_back(button.id);
      net::press(button.id, true);
      return;
  }
}

void onTouchDown(int x, int y, uint32_t now) {
  touch = TouchState{};
  touch.down = true;
  touch.x0 = touch.x = x;
  touch.y0 = touch.y = y;
  touch.t0 = touch.lastSeen = now;
  lastTouch = now;
  if (dimmed) {
    // The first touch while dimmed only wakes the screen; it never presses.
    setDimmed(false);
    touch.swallow = true;
    return;
  }
  if (screen == Screen::Settings) {
    for (int i = 0; i < static_cast<int>(ui::SettingsItem::Count); i++) {
      if (ui::settingsItemRect(static_cast<ui::SettingsItem>(i)).contains(x, y)) {
        touch.target = TouchState::Target::Item;
        touch.index = i;
      }
    }
    return;
  }
  if (fd::gearRect().contains(x, y)) {
    touch.target = TouchState::Target::Gear;
    return;
  }
  if (toastShown && toastArea().contains(x, y)) {
    // A tap on the toast only closes it: the buttons under it can't be seen.
    hideToast();
    touch.swallow = true;
    return;
  }
  if (!gridMode()) return;
  const fd::Grid grid = currentGrid();
  if (grid.pages > 1 && fd::pagePrevRect().contains(x, y)) {
    touch.target = TouchState::Target::Prev;
  } else if (grid.pages > 1 && fd::pageNextRect().contains(x, y)) {
    touch.target = TouchState::Target::Next;
  } else {
    const int slot = fd::slotAt(grid, x, y);
    const int index = fd::indexAt(grid, page, slot, static_cast<int>(view.deck.buttons.size()));
    if (index >= 0) {
      touch.target = TouchState::Target::Slot;
      touch.index = index;
      touch.buttonId = view.deck.buttons[static_cast<size_t>(index)].id;
    }
  }
}

void onTouchUp(uint32_t now) {
  touch.down = false;
  if (touch.swallow || touch.fired) return;
  if (screen == Screen::Settings) {
    if (touch.target == TouchState::Target::Item &&
        ui::settingsItemRect(static_cast<ui::SettingsItem>(touch.index)).contains(touch.x, touch.y)) {
      settingsAction(static_cast<ui::SettingsItem>(touch.index));
    }
    return;
  }
  switch (touch.target) {
    case TouchState::Target::Gear:
      showToast("Hold the gear for 5 seconds to open Settings.", Tone::Unknown);
      return;
    case TouchState::Target::Prev:
      changePage(-1);
      return;
    case TouchState::Target::Next:
      changePage(1);
      return;
    default:
      break;
  }
  if (touch.moved) {
    if (gridMode()) changePage(fd::swipeDirection(touch.x0, touch.y0, touch.x, touch.y));
    return;
  }
  // By id: a deck that arrived while the finger was down may have moved it,
  // and a button that's gone is never pressed in its place.
  if (touch.target == TouchState::Target::Slot) tapButton(indexOfId(touch.buttonId), now);
}

void updateTouch(uint32_t now) {
  int32_t x = 0;
  int32_t y = 0;
  const bool touching = display.getTouch(&x, &y) > 0;
  if (touching) {
    if (!touch.down) {
      onTouchDown(x, y, now);
    } else {
      touch.x = x;
      touch.y = y;
      touch.lastSeen = now;
      lastTouch = now;
      if (std::abs(x - touch.x0) > 18 || std::abs(y - touch.y0) > 18) touch.moved = true;
    }
    if (screen == Screen::Deck && !touch.swallow && !touch.fired && !touch.moved &&
        touch.target == TouchState::Target::Gear && now - touch.t0 >= timing::longPressMs) {
      touch.fired = true;
      openSettings();
    }
  } else if (touch.down && now - touch.lastSeen > 80) {
    onTouchUp(now);
  }
}

// ── Network results ─────────────────────────────────────────────────────────

void applyNet(uint32_t now) {
  const uint32_t deckVersion = view.deckVersion;
  const int armedIndex = armer.armed(now);
  const std::string armedId =
      armedIndex >= 0 && armedIndex < static_cast<int>(view.deck.buttons.size())
          ? view.deck.buttons[static_cast<size_t>(armedIndex)].id
          : std::string();
  if (net::sync(view) && view.deckVersion != deckVersion) {
    // A new deck (or the same one again): indexes may have moved, so the
    // armed button and the finger's button are followed by id.
    const int moved = indexOfId(armedId);
    if (moved >= 0 && view.deck.buttons[static_cast<size_t>(moved)].confirm) {
      armer.moveTo(moved);
    } else {
      armer.disarm();
    }
    if (touch.target == TouchState::Target::Slot) {
      touch.index = indexOfId(touch.buttonId);
      if (touch.index < 0) touch.target = TouchState::Target::None;
    }
    const fd::Grid grid = currentGrid();
    if (page >= grid.pages) page = grid.pages - 1;
  }
  net::Event event;
  while (net::nextEvent(event)) {
    if (event.type == net::EventType::PressDone) {
      inFlight.erase(std::remove(inFlight.begin(), inFlight.end(), event.buttonId), inFlight.end());
      if (event.needsConfirm) {
        for (size_t i = 0; i < view.deck.buttons.size(); i++)
          if (view.deck.buttons[i].id == event.buttonId) armer.arm(static_cast<int>(i), now);
      }
    }
    if (screen == Screen::Deck) showToast(event.message, event.tone);
  }
}

enum class BootChoice : uint8_t { Start, Setup, Recalibrate };

/**
 * Watches the splash window: BOOT held opens setup; a finger held on the
 * screen redoes the touch calibration. The finger is read raw, so this works
 * however wrong the saved calibration is (taps that miss the gear can't
 * reach Settings → Recalibrate). A press that's still going when the window
 * ends gets up to 2 s more.
 */
BootChoice bootChoice(uint32_t windowMs) {
  const uint32_t start = millis();
  bool boot = false;
  bool finger = false;
  uint32_t bootSince = 0;
  uint32_t fingerSince = 0;
  uint32_t fingerSeen = 0;
  for (;;) {
    const uint32_t now = millis();
    if (digitalRead(board::kPinBoot) == LOW) {
      if (!boot) bootSince = now;
      boot = true;
      if (now - bootSince >= kBootHoldMs) return BootChoice::Setup;
    } else {
      boot = false;
    }
    uint16_t rawX = 0;
    uint16_t rawY = 0;
    if (display.getTouchRaw(&rawX, &rawY) > 0) {
      if (!finger) fingerSince = now;
      finger = true;
      fingerSeen = now;
      if (now - fingerSince >= kRecalibrateHoldMs) return BootChoice::Recalibrate;
    } else if (finger && now - fingerSeen > 100) {
      finger = false;  // lifted (gaps under 100 ms are the touch panel dropping a reading)
    }
    const uint32_t elapsed = now - start;
    if (elapsed >= windowMs && !boot && !finger) return BootChoice::Start;
    if (elapsed >= windowMs + 2000) return BootChoice::Start;
    delay(10);
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  Serial.println("\n[frogdeck] Frog Deck " FW_VERSION);
  pinMode(board::kPinBoot, INPUT_PULLUP);
  settings = store::load();
  display.start(settings.driver, settings.swapRedBlue, settings.flip);
  display.setBrightness(kBrightness);
  if (settings.hasCalibration) {
    display.setTouchCalibrate(settings.calibration);
  } else {
    calibrate();
  }

  const bool linkOk = fd::parseLink(settings.link, deviceLink, FD_ALLOW_HTTP);
  const bool configured = !settings.ssid.empty() && linkOk;
  const std::string splashLine = configured ? "Joining " + settings.ssid + "..." : "Let's set it up.";
  ui::drawSplash(display, splashLine, "v" FW_VERSION "  -  hold BOOT now to open setup",
                 "Taps missing? Hold a finger on the screen now.");
  // BOOT (GPIO 0) is only read after start-up: held while plugging in, it
  // puts the ESP32 in flashing mode instead.
  BootChoice choice = bootChoice(kBootWindowMs);
  if (choice == BootChoice::Recalibrate) {
    calibrate();
    // Then BOOT still gets its chance to open setup.
    ui::drawSplash(display, splashLine, "v" FW_VERSION "  -  hold BOOT now to open setup");
    choice = bootChoice(kBootWindowMs);
    if (choice == BootChoice::Recalibrate) choice = BootChoice::Start;
  }
  const bool wantSetup = choice == BootChoice::Setup;
  if (wantSetup || !configured) {
    std::string note;
    if (!settings.link.empty() && !linkOk) note = "The saved link isn't a device link.";
    portal::run(display, settings, note);
  }

  barSprite.setColorDepth(16);
  barSprite.createSprite(fd::kScreenW, fd::kBarH);
  buttonSprite.setColorDepth(16);
  display.fillScreen(fd::palette::background);
  startWifi();
  net::start(deviceLink, board::driverWire(settings.driver));
  lastTouch = millis();
  Serial.printf("[frogdeck] free heap %u\n", static_cast<unsigned>(ESP.getFreeHeap()));
}

void loop() {
  const uint32_t now = millis();
  updateWifi(now);
  applyNet(now);
  updateTouch(now);
  if (!dimmed && now - lastTouch > timing::dimAfterMs) setDimmed(true);
  if (screen == Screen::Deck) {
    renderDeck(now);
  } else if (now - lastTouch > kSettingsIdleMs && now - settingsSince > kSettingsIdleMs) {
    closeSettings();
  }
  delay(10);
}
