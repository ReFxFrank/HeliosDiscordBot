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
constexpr uint32_t kScreenResetMs = 3000;    // BOOT held this long while running: the default screen type
constexpr uint32_t kRecalibrateHoldMs = 1500;  // a finger held this long on the splash: touch setup

board::Display display;
lgfx::LGFX_Sprite barSprite(&display);
lgfx::LGFX_Sprite buttonSprite(&display);

store::Settings settings;
fd::Link deviceLink;

enum class Screen : uint8_t { Deck, Settings, Updating };
Screen screen = Screen::Deck;

// ── Wi-Fi ───────────────────────────────────────────────────────────────────

volatile uint8_t disconnectReason = 0;  // written by the Wi-Fi event task
volatile uint32_t disconnects = 0;
uint32_t disconnectsSeen = 0;
bool wifiUp = false;
bool wifiEverUp = false;
uint32_t nextWifiTry = 0;
fd::WifiJoin wifiJoin;

using fd::WifiProblem;

WifiProblem wifiProblem() { return wifiJoin.problem(); }

void wifiBegin() {
  WiFi.disconnect(false, false);
  WiFi.begin(settings.ssid.c_str(), settings.pass.empty() ? nullptr : settings.pass.c_str());
}

void startWifi() {
  uint8_t mac[6] = {0};
  board::wifiMac(mac);
  std::string host = fd::apName(mac);
  std::transform(host.begin(), host.end(), host.begin(), [](char c) { return static_cast<char>(tolower(c)); });
  WiFi.onEvent([](arduino_event_id_t event, arduino_event_info_t info) {
    if (event != ARDUINO_EVENT_WIFI_STA_DISCONNECTED) return;
    disconnectReason = info.wifi_sta_disconnected.reason;
    disconnects = disconnects + 1;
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
    wifiJoin.joined();
    wifiEverUp = true;
    Serial.printf("[wifi] connected, %d dBm\n", WiFi.RSSI());
  }
  if (!up && wifiUp) {
    nextWifiTry = now + 3000;
    Serial.println("[wifi] lost");
  }
  wifiUp = up;
  if (disconnects != disconnectsSeen) {
    disconnectsSeen = disconnects;
    const int reason = disconnectReason;
    if (!up && wifiJoin.failed(reason)) {
      Serial.printf("[wifi] couldn't join or lost it, reason %d\n", reason);
      nextWifiTry = now + wifiJoin.retryMs();
    }
  }
  if (!up && fd::reached(now, nextWifiTry)) {
    wifiBegin();
    nextWifiTry = now + 15000;  // a try that fails says so sooner; this is for one that hangs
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

// The update button in Settings, and the update screen.
uint32_t updateButtonKey = 0;
bool updateArmed = false;  // tapped once: a second tap installs it
uint32_t updateArmedAt = 0;
int updateDrawn = -1;       // the percentage on the screen; -2: the failure message
uint32_t updateFailedAt = 0;
bool updateMentioned = false;
// Screen, Swap and Flip restart the deck and can make it unreadable: two taps.
int settingArmed = -1;  // a ui::SettingsItem
uint32_t settingArmedAt = 0;

struct TouchState {
  enum class Target : uint8_t { None, Slot, Gear, Prev, Next, Item, Setup };
  bool down = false;
  bool swallow = false;
  bool moved = false;
  int x0 = 0;
  int y0 = 0;
  int x = 0;
  int y = 0;
  uint32_t t0 = 0;
  uint32_t lastSeen = 0;
  int readings = 0;
  Target target = Target::None;
  int index = -1;
  std::string buttonId;  // Target::Slot: the button touched (indexes move when a new deck arrives)
};
TouchState touch;
// Running: the deck was just swiped, turned or uncovered, so a touch that lands
// on a button now is more likely the tail of that than a press.
fd::Hold pressGuard;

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
  return bar;
}

struct Message {
  const char* icon = nullptr;
  std::string title;
  std::string body;
  bool setup = false;  // with a "Set up Wi-Fi & link" button
};

Message bodyMessage() {
  Message m;
  if (view.linkGone) {
    m.icon = "link-off";
    m.title = "This deck's link doesn't work.";
    m.body = "Copy its link again on the dashboard (Frog Deck page, Devices), then set it up here.";
    m.setup = true;
  } else if (!view.deck.valid) {
    if (!wifiUp) {
      const WifiProblem problem = wifiProblem();
      if (problem == WifiProblem::Password) {
        m.icon = "wifi-off";
        m.title = "Can't join \"" + settings.ssid + "\"";
        m.body = "Wrong Wi-Fi password? Still trying...";
        m.setup = true;
      } else if (problem == WifiProblem::NotFound) {
        m.icon = "wifi-off";
        m.title = "Can't find \"" + settings.ssid + "\"";
        m.body = "Is the router on and in range? (2.4 GHz only.) Still trying...";
        m.setup = true;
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
    const uint32_t k =
        ui::hash(ui::hash(ui::hash(ui::hash(1, m.icon ? m.icon : ""), m.title), m.body), m.setup ? 1u : 0u);
    if (forceFull || k != bodyKey) {
      ui::drawMessage(display, m.icon, m.title, m.body, m.setup ? "Set up Wi-Fi & link" : "");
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

struct UpdateButton {
  std::string label;
  bool ready = false;
};

UpdateButton updateButton(uint32_t now) {
  if (updateArmed && now - updateArmedAt >= timing::armMs) updateArmed = false;
  switch (view.update) {
    case net::UpdatePhase::Checking: return {"Checking for updates...", false};
    case net::UpdatePhase::UpToDate: return {"Up to date (" FW_VERSION "). Tap to check again", false};
    case net::UpdatePhase::Available:
      if (view.status.valid && view.status.live) return {"Update to " + view.updateTo + " after the stream", false};
      if (updateArmed) return {"Tap again to install " + view.updateTo, true};
      return {"Update to " + view.updateTo, true};
    default: return {wifiUp ? "Check for updates" : "No Wi-Fi: can't check for updates", false};
  }
}

void drawSettingsScreen();

void renderSettings(uint32_t now) {
  if (settingArmed >= 0 && now - settingArmedAt >= timing::armMs) {
    settingArmed = -1;
    drawSettingsScreen();
  }
  const UpdateButton button = updateButton(now);
  const uint32_t key = ui::hash(ui::hash(3, button.label), button.ready ? 1u : 0u);
  if (key == updateButtonKey) return;
  updateButtonKey = key;
  ui::drawSettingsUpdate(display, button.label, button.ready);
}

void drawSettingsScreen() {
  const UpdateButton button = updateButton(millis());
  updateButtonKey = ui::hash(ui::hash(3, button.label), button.ready ? 1u : 0u);
  ui::SettingsModel model;
  model.update = button.label;
  model.updateReady = button.ready;
  model.name = deviceName();
  model.kind = view.hello.valid || view.deck.valid ? (isMods() ? "mods' deck" : "streamer") : "";
  model.channel = view.hello.channel;
  model.firmware = FW_VERSION;
  model.wifi = settings.ssid + (wifiUp ? std::string(", ") + fd::signalWords(WiFi.RSSI()) : ", not connected");
  model.link = fd::maskLink(deviceLink);
  model.driver = board::driverLabel(settings.driver);
  model.armed = settingArmed;
  model.swapColors = settings.swapRedBlue;
  model.flip = settings.flip;
  ui::drawSettings(display, model);
}

void openSettings() {
  screen = Screen::Settings;
  settingsSince = millis();
  updateArmed = false;
  settingArmed = -1;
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

/** The update screen: the progress bar, then a restart, or what went wrong. */
void renderUpdating(uint32_t now) {
  if (view.update == net::UpdatePhase::Installed) {
    store::saveUpdatingTo(view.updateTo);
    restartWith("Starting " + view.updateTo);
  }
  if (view.update == net::UpdatePhase::Installing) {
    if (updateDrawn != view.updatePercent) ui::drawUpdateProgress(display, view.updatePercent);
    updateDrawn = view.updatePercent;
    return;
  }
  if (view.update == net::UpdatePhase::Failed && updateDrawn != -2) {
    ui::drawFullMessage(display, "The update didn't finish",
                        view.updateProblem + " Nothing has changed: this is still " FW_VERSION ".");
    updateDrawn = -2;
    updateFailedAt = now;
  }
  if (updateDrawn == -2 && now - updateFailedAt > 10000) openSettings();
}

void tapUpdate(uint32_t now) {
  if (view.update != net::UpdatePhase::Available) {
    if (wifiUp && view.update != net::UpdatePhase::Checking) net::checkUpdate();
    return;
  }
  if (!wifiUp || (view.status.valid && view.status.live)) return;
  if (!updateArmed) {
    updateArmed = true;
    updateArmedAt = now;
    return;
  }
  updateArmed = false;
  screen = Screen::Updating;
  updateDrawn = 0;
  ui::drawUpdate(display, view.updateTo, 0);
  net::installUpdate();
}

/**
 * Start-up after a new screen type: it has to be kept by hand, because a wrong
 * one mirrors or cuts off the picture and Settings can't be read any more.
 */
void confirmDriver() {
  constexpr uint32_t kTrialMs = 20000;
  ui::drawKeepScreen(display, board::driverLabel(settings.driver));
  const uint32_t start = millis();
  int drawn = -1;
  int readings = 0;
  while (millis() - start < kTrialMs) {
    const int left = static_cast<int>((kTrialMs - (millis() - start) + 999) / 1000);
    if (left != drawn) ui::drawKeepScreenSeconds(display, left);
    drawn = left;
    int32_t x = 0;
    int32_t y = 0;
    const bool onKeep = display.getTouch(&x, &y) > 0 && ui::keepScreenRect().contains(x, y);
    readings = onKeep ? readings + 1 : 0;
    if (readings >= 4) {
      store::endDriverTrial();
      settings.driverBefore.clear();
      return;
    }
    delay(10);
  }
  store::saveDriver(board::driverFromStore(settings.driverBefore.c_str()));
  store::endDriverTrial();
  restartWith("Going back");
}

void settingsAction(ui::SettingsItem item) {
  if (item == ui::SettingsItem::ScreenType || item == ui::SettingsItem::SwapColors || item == ui::SettingsItem::Flip) {
    const uint32_t now = millis();
    if (settingArmed != static_cast<int>(item) || now - settingArmedAt >= timing::armMs) {
      settingArmed = static_cast<int>(item);
      settingArmedAt = now;
      drawSettingsScreen();
      return;
    }
  }
  switch (item) {
    case ui::SettingsItem::Update:
      tapUpdate(millis());
      return;
    case ui::SettingsItem::ScreenType: {
      const board::Driver next = board::nextDriver(settings.driver);
      store::tryDriver(next, settings.driver);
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

void guardPresses(uint32_t now) { pressGuard.start(now, timing::pressGuardMs); }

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
  touch.readings = 1;
  lastTouch = now;
  if (dimmed) {
    // The first touch while dimmed only wakes the screen; it never presses.
    setDimmed(false);
    touch.swallow = true;
    return;
  }
  if (screen == Screen::Updating) return;
  if (screen == Screen::Settings) {
    for (int i = 0; i < static_cast<int>(ui::SettingsItem::Count); i++) {
      if (ui::settingsItemRect(static_cast<ui::SettingsItem>(i)).contains(x, y)) {
        touch.target = TouchState::Target::Item;
        touch.index = i;
      }
    }
    return;
  }
  if (fd::gearTouch(gridMode() && currentGrid().pages > 1).contains(x, y)) {
    touch.target = TouchState::Target::Gear;
    return;
  }
  if (toastShown && toastArea().contains(x, y)) {
    // A tap on the toast only closes it: the buttons under it can't be seen.
    hideToast();
    touch.swallow = true;
    return;
  }
  if (!gridMode()) {
    if (bodyMessage().setup && fd::setupActionRect().contains(x, y)) touch.target = TouchState::Target::Setup;
    return;
  }
  const fd::Grid grid = currentGrid();
  if (grid.pages > 1 && fd::pagePrevTouch().contains(x, y)) {
    touch.target = TouchState::Target::Prev;
  } else if (grid.pages > 1 && fd::pageNextTouch().contains(x, y)) {
    touch.target = TouchState::Target::Next;
  } else if (!pressGuard.holding(now)) {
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
  // A swipe, or a tap on anything but a button, is followed by a moment without
  // presses. A tap that hit nothing (or came in that moment) doesn't extend it.
  const bool control = touch.target != TouchState::Target::Slot && touch.target != TouchState::Target::None;
  if (touch.swallow || touch.moved || control) guardPresses(now);
  if (touch.swallow) return;
  if (screen == Screen::Updating) {
    if (updateDrawn == -2) openSettings();
    return;
  }
  if (screen == Screen::Settings) {
    if (touch.target == TouchState::Target::Item &&
        ui::settingsItemRect(static_cast<ui::SettingsItem>(touch.index)).contains(touch.x, touch.y)) {
      settingsAction(static_cast<ui::SettingsItem>(touch.index));
    }
    return;
  }
  switch (touch.target) {
    case TouchState::Target::Gear:
      // Settings does no harm, and the corner jitters: anything but a swipe opens it.
      if (fd::swipeDirection(touch.x0, touch.y0, touch.x, touch.y) != 0) break;
      openSettings();
      return;
    case TouchState::Target::Setup:
      if (fd::setupActionRect().contains(touch.x, touch.y)) portal::run(display, settings, "");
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
  if (touch.target == TouchState::Target::Slot &&
      fd::isPress(touch.moved, touch.readings, touch.lastSeen - touch.t0))
    tapButton(indexOfId(touch.buttonId), now);
}

void updateTouch(uint32_t now) {
  int32_t x = 0;
  int32_t y = 0;
  const bool touching = display.getTouch(&x, &y) > 0;
  if (touching) {
    // Calibrated readings near the edge can land outside the screen, where nothing is.
    x = fd::onScreen(x, fd::kScreenW);
    y = fd::onScreen(y, fd::kScreenH);
    if (!touch.down) {
      onTouchDown(x, y, now);
    } else {
      touch.x = x;
      touch.y = y;
      touch.lastSeen = now;
      touch.readings++;
      lastTouch = now;
      if (fd::leftTap(touch.x0, touch.y0, x, y)) touch.moved = true;
    }
  } else if (touch.down && now - touch.lastSeen > timing::liftMs) {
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
  // How the last wireless update went (once), and a word about a new one.
  if (!settings.updatingTo.empty() && screen == Screen::Deck) {
    const bool started = settings.updatingTo == FW_VERSION;
    if (!started || view.server == Tone::Good || view.linkGone) {
      showToast(started ? "Updated to " FW_VERSION "."
                        : settings.updatingTo + " didn't work, so it went back to " FW_VERSION ".",
                started ? Tone::Good : Tone::Warn);
      settings.updatingTo.clear();
      store::saveUpdatingTo("");
    }
  }
  if (!updateMentioned && view.update == net::UpdatePhase::Available && screen == Screen::Deck && !toastShown &&
      view.status.valid && !view.status.live) {
    updateMentioned = true;
    showToast("Update " + view.updateTo + " is ready. Tap the gear to install it.", Tone::Unknown);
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

  if (!settings.driverBefore.empty()) confirmDriver();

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

/**
 * The way out of a screen type that can't be read: BOOT works without seeing
 * anything. A press still going from start-up doesn't count.
 */
void updateBootButton(uint32_t now) {
  static bool released = false;
  static uint32_t since = 0;
  if (digitalRead(board::kPinBoot) != LOW) {
    released = true;
    since = now;
    return;
  }
  if (!released || screen == Screen::Updating || now - since < kScreenResetMs) return;
  store::resetScreenType();
  restartWith("Screen type reset");
}

void loop() {
  const uint32_t now = millis();
  updateBootButton(now);
  updateWifi(now);
  applyNet(now);
  updateTouch(now);
  if (screen == Screen::Updating) lastTouch = now;
  if (!dimmed && now - lastTouch > timing::dimAfterMs) setDimmed(true);
  if (screen == Screen::Deck) {
    renderDeck(now);
  } else if (screen == Screen::Updating) {
    renderUpdating(now);
  } else if (now - lastTouch > kSettingsIdleMs && now - settingsSince > kSettingsIdleMs) {
    closeSettings();
  } else {
    renderSettings(now);
  }
  delay(10);
}
