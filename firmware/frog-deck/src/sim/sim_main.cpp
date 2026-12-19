// The UI simulator: draws the Frog Deck's screens with the same code as the
// device (lib/frogdeck_ui) into a 320 x 240 sprite on the host and writes
// each one as a PPM. `node build.mjs --sim` builds it in Docker and turns the
// PPMs into PNGs in firmware/frog-deck/.out/sim/. It's for checking layout
// and colours without a board; it doesn't talk to a server.
#include <cstdio>
#include <cstring>
#include <string>

#include <LovyanGFX.hpp>

#include "fd_color.h"
#include "fd_layout.h"
#include "fd_model.h"
#include "fd_ui.h"
#include "fd_version.h"

using namespace fd;

namespace {

std::string outDir = ".";

void save(lgfx::LGFX_Sprite& screen, const char* name) {
  const std::string path = outDir + "/" + name + ".ppm";
  FILE* file = std::fopen(path.c_str(), "wb");
  if (!file) {
    std::perror(path.c_str());
    return;
  }
  std::fprintf(file, "P6\n%d %d\n255\n", kScreenW, kScreenH);
  for (int y = 0; y < kScreenH; y++) {
    for (int x = 0; x < kScreenW; x++) {
      const auto c = screen.readPixelRGB(x, y);
      const unsigned char rgb[3] = {c.R8(), c.G8(), c.B8()};
      std::fwrite(rgb, 1, 3, file);
    }
  }
  std::fclose(file);
  std::printf("sim: %s\n", path.c_str());
}

Deck deckFrom(const std::string& json) {
  Deck deck;
  if (!parseDeck(json.c_str(), json.size(), deck)) std::printf("sim: bad deck JSON\n");
  return deck;
}

Status statusFrom(const std::string& json) {
  Status status;
  if (!parseStatus(json.c_str(), json.size(), status)) std::printf("sim: bad status JSON\n");
  return status;
}

std::string button(const char* id, const char* label, const char* icon, const char* color, const char* edge,
                   const char* ink, bool confirm) {
  std::string out = R"({"id":")";
  out += id;
  out += R"(","label":")";
  out += label;
  out += R"(","icon":)";
  out += icon ? std::string("\"") + icon + "\"" : "null";
  out += R"(,"emoji":null,"color":")";
  out += color;
  out += R"(","edge":")";
  out += edge;
  out += R"(","ink":")";
  out += ink;
  out += R"(","confirm":)";
  out += confirm ? "true" : "false";
  out += "}";
  return out;
}

// The deck's swatches (DECK_SWATCHES): pink, green, cream, plus a custom navy.
#define PINK "#f4b9c4", "#c9848f", "#4a2c24"
#define GREEN "#a9cf8f", "#6f9e5d", "#2f3f22"
#define CREAM "#fbf1de", "#d8c29d", "#4a2c24"
#define NAVY "#1b2a4a", "#131e35", "#fffaf0"

std::string deckJson(const char* kind, int columns, const std::string& buttons, bool off = false) {
  return std::string(R"({"rev":"0f3a9c51e2b7d4","name":")") +
         (std::strcmp(kind, "mods") == 0 ? "Mod deck" : "Desk deck") + R"(","kind":")" + kind +
         R"(","columns":)" + std::to_string(columns) + (off ? R"(,"off":true)" : "") + R"(,"buttons":[)" + buttons +
         "]}";
}

const char* kStatus = R"({"rev":"0f3a9c51e2b7d4","overlay":true,"app":"streamlabs","connected":true,
  "obs":{"tone":"good","text":"Streamlabs"},"vts":{"tone":"warn","text":"VTS not found"},"live":true,
  "scene":"Just Chatting","lit":{"deck-chat":"on_air","deck-mic":"muted","deck-end":"live","deck-cam":"shown",
  "deck-music":"paused","deck-brb":"offline"},"answers":[]})";

struct Scene {
  Deck deck;
  Status status;
  ui::BarModel bar;
  int page = 0;
  int pressed = -1;
  int armed = -1;
  bool armedBright = true;
  bool greyed = false;
  std::string toast;
  Tone toastTone = Tone::Good;
};

void drawDeck(lgfx::LGFX_Sprite& g, const Scene& scene) {
  g.fillScreen(palette::background);
  ui::BarModel bar = scene.bar;
  const Grid grid = gridFor(scene.deck.columns, static_cast<int>(scene.deck.buttons.size()));
  bar.page = scene.page;
  bar.pages = grid.pages;
  bar.name = scene.deck.name;
  bar.mods = scene.deck.kind == DeviceKind::Mods;
  ui::drawBar(g, 0, 0, bar);
  const int iconSize = iconSizeFor(grid.columns);
  for (int slot = 0; slot < grid.perPage; slot++) {
    const int index = indexAt(grid, scene.page, slot, static_cast<int>(scene.deck.buttons.size()));
    if (index < 0) continue;
    const Button& b = scene.deck.buttons[static_cast<size_t>(index)];
    ui::Look look = ui::Look::Normal;
    if (scene.greyed) look = ui::Look::Greyed;
    else if (index == scene.armed) look = scene.armedBright ? ui::Look::ArmedBright : ui::Look::Armed;
    else if (index == scene.pressed) look = ui::Look::Pressed;
    const Rect r = slotRect(grid, slot);
    ui::drawButton(g, r.x, r.y, r.w, r.h, iconSize, b, scene.status.litFor(b.id), look);
  }
  if (!scene.toast.empty()) {
    // As on the device (main.cpp placeToast): never over the armed button.
    const bool top = scene.armed >= 0 && pageOf(grid, scene.armed) == scene.page &&
                     toastCovers(grid, scene.armed - scene.page * grid.perPage);
    const Rect t = toastRect(top);
    ui::drawToast(g, t.x, t.y, t.w, t.h, scene.toast, scene.toastTone);
  }
}

ui::BarModel goodBar() {
  ui::BarModel bar;
  bar.wifi = Tone::Good;
  bar.server = Tone::Good;
  bar.app = Tone::Good;
  bar.vts = Tone::Warn;
  bar.live = true;
  return bar;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc > 1) outDir = argv[1];
  lgfx::LGFX_Sprite screen;
  screen.setColorDepth(16);
  if (!screen.createSprite(kScreenW, kScreenH)) {
    std::printf("sim: no memory for the sprite\n");
    return 1;
  }

  const std::string streamerButtons =
      button("deck-chat", "Just Chatting", "monitor", GREEN, false) + "," +
      button("deck-game", "Gaming", "gamepad", GREEN, false) + "," +
      button("deck-brb", "Be Right Back", "coffee", CREAM, false) + "," +
      button("deck-mic", "Mic", "mic-off", CREAM, false) + "," +
      button("deck-cam", "Camera", "camera", PINK, false) + "," +
      button("deck-music", "Lofi music", "music", CREAM, false) + "," +
      button("deck-frog", "Ribbit", nullptr, NAVY, false) + "," +
      button("deck-wave", "Wave hello", "smile", PINK, false) + "," +
      button("deck-rain", "Rainy day", "rain", GREEN, false) + "," +
      button("deck-hype", "Hype!", "sparkles", PINK, false) + "," +
      button("deck-live", "Go Live", "radio", GREEN, true) + "," +
      button("deck-end", "End Stream", "power", PINK, true);

  // 1. The streamer's deck: 4 columns, lit states, live.
  Scene main;
  main.deck = deckFrom(deckJson("streamer", 4, streamerButtons));
  main.status = statusFrom(kStatus);
  main.bar = goodBar();
  drawDeck(screen, main);
  save(screen, "01-deck-streamer");

  // 2. The same with End Stream armed ("Tap again") and a toast.
  Scene armed = main;
  armed.armed = 11;
  armed.toast = "Switched to Just Chatting.";
  drawDeck(screen, armed);
  save(screen, "02-deck-armed-toast");

  // 3. A press in flight and an amber toast.
  Scene pressed = main;
  pressed.pressed = 0;
  pressed.toast = "Sent, but the Bonk overlay isn't open in OBS or Streamlabs, so nothing will happen.";
  pressed.toastTone = Tone::Warn;
  drawDeck(screen, pressed);
  save(screen, "03-deck-pressed-warn");

  // 4. The mods' device: 3 columns, 2 pages, a red toast.
  std::string modButtons;
  const char* names[] = {"Bonk", "Barrage", "Hug", "Confetti", "Hydrate!", "Stretch", "Lurk", "Pet the frog",
                         "Clip that", "Raid time", "Goodnight"};
  const char* icons[] = {"zap", "sparkles", "heart", "party", "coffee", "leaf", "ghost", "flower", "clapperboard",
                         "megaphone", "moon"};
  for (int i = 0; i < 11; i++) {
    if (i) modButtons += ",";
    const std::string id = "mod-" + std::to_string(i);
    modButtons += i % 3 == 0   ? button(id.c_str(), names[i], icons[i], PINK, false)
                  : i % 3 == 1 ? button(id.c_str(), names[i], icons[i], GREEN, false)
                               : button(id.c_str(), names[i], icons[i], CREAM, false);
  }
  Scene mods;
  mods.deck = deckFrom(deckJson("mods", 3, modButtons));
  mods.status = statusFrom(R"({"rev":"0f3a9c51e2b7d4","overlay":true,"app":"obs","connected":true,
    "obs":{"tone":"good","text":"OBS"},"vts":{"tone":"good","text":"VTube Studio"},"live":false,"scene":null,
    "lit":{},"answers":[]})");
  mods.bar = goodBar();
  mods.bar.live = false;
  mods.bar.vts = Tone::Good;
  mods.toast = "Only the streamer can press that one.";
  mods.toastTone = Tone::Bad;
  drawDeck(screen, mods);
  save(screen, "04-deck-mods-3col");
  mods.page = 1;
  mods.toast.clear();
  drawDeck(screen, mods);
  save(screen, "05-deck-mods-page2");

  // 6. Wi-Fi lost: the last deck, greyed out.
  Scene offline = main;
  offline.greyed = true;
  offline.bar.wifi = Tone::Bad;
  offline.bar.server = Tone::Warn;
  offline.bar.app = Tone::Unknown;
  offline.bar.vts = Tone::Unknown;
  offline.bar.live = false;
  drawDeck(screen, offline);
  save(screen, "06-deck-offline");

  // 7. A 6-column deck with 32 buttons, last page.
  std::string many;
  for (int i = 0; i < 32; i++) {
    if (i) many += ",";
    const std::string id = "b-" + std::to_string(i);
    const std::string label = "Button " + std::to_string(i + 1);
    if (i % 2) many += button(id.c_str(), label.c_str(), icons[i % 11], GREEN, false);
    else many += button(id.c_str(), label.c_str(), icons[i % 11], CREAM, false);
  }
  Scene big;
  big.deck = deckFrom(deckJson("streamer", 6, many));
  big.bar = goodBar();
  big.page = 2;
  drawDeck(screen, big);
  save(screen, "07-deck-32-buttons-page3");

  // 8-10. Message screens.
  ui::BarModel bar = goodBar();
  bar.live = false;
  bar.name = "Mod deck";
  bar.mods = true;
  screen.fillScreen(palette::background);
  ui::drawBar(screen, 0, 0, bar);
  ui::drawMessage(screen, "lock", "The mods' deck is switched off.",
                  "The streamer can switch it on from the Frog Deck page on the dashboard.");
  save(screen, "08-mods-off");

  bar = ui::BarModel{};
  bar.wifi = Tone::Good;
  bar.server = Tone::Bad;
  bar.name = "Desk deck";
  screen.fillScreen(palette::background);
  ui::drawBar(screen, 0, 0, bar);
  ui::drawMessage(screen, "link-off", "This deck's link doesn't work.",
                  "Copy its link again on the dashboard (Frog Deck page, Devices), then set it up here.",
                  "Set up Wi-Fi & link");
  save(screen, "09-link-gone");

  bar = ui::BarModel{};
  bar.wifi = Tone::Bad;
  bar.name = "Frog Deck";
  screen.fillScreen(palette::background);
  ui::drawBar(screen, 0, 0, bar);
  ui::drawMessage(screen, "wifi-off", "Can't join \"Froggo Home\"",
                  "Wrong Wi-Fi password? Still trying...", "Set up Wi-Fi & link");
  save(screen, "10-wifi-wrong-password");

  // 11. Setup (captive portal).
  ui::SetupModel setup;
  setup.apName = "FrogDeck-AB0C";
  setup.apPassword = "kq7mx2td";
  setup.qr = "WIFI:T:WPA;S:FrogDeck-AB0C;P:kq7mx2td;;";
  setup.note = "Saved Wi-Fi: Froggo Home";
  setup.canCancel = true;
  ui::drawSetup(screen, setup);
  save(screen, "11-setup");

  // 12. Settings.
  ui::SettingsModel settings;
  settings.name = "Desk deck";
  settings.kind = "streamer";
  settings.channel = "thesleepyfroggo";
  settings.firmware = FW_VERSION;
  settings.wifi = "Froggo Home, good";
  settings.link = "thesleepyfroggo.com/...wxyz";
  settings.driver = "ST7789";
  settings.update = "Up to date (" FW_VERSION "). Tap to check again";
  ui::drawSettings(screen, settings);
  save(screen, "12-settings");

  // 13-15. Boot, touch calibration, saved.
  ui::drawSplash(screen, "Joining Froggo Home...", "v" FW_VERSION "  -  hold BOOT now to open setup",
                 "Taps missing? Hold a finger on the screen now.");
  save(screen, "13-splash");
  ui::drawCalibrationIntro(screen);
  save(screen, "14-calibration");
  ui::drawFullMessage(screen, "Saved!", "Your Frog Deck is restarting and joining Froggo Home.");
  save(screen, "15-saved");

  // 16-18. Wireless updates.
  settings.update = "Update to 9.9.9";
  settings.updateReady = true;
  ui::drawSettings(screen, settings);
  save(screen, "16-settings-update");
  ui::drawUpdate(screen, "9.9.9", 0);
  for (int percent = 1; percent <= 43; percent++) ui::drawUpdateProgress(screen, percent);
  save(screen, "17-updating");
  for (int percent = 44; percent <= 100; percent++) ui::drawUpdateProgress(screen, percent);
  save(screen, "17b-updating-done");
  ui::drawFullMessage(screen, "The update didn't finish",
                      "The download stopped halfway. Nothing has changed: this is still " FW_VERSION ".");
  save(screen, "18-update-failed");
  settings.armed = static_cast<int>(ui::SettingsItem::ScreenType);
  ui::drawSettings(screen, settings);
  save(screen, "19-settings-tap-again");
  ui::drawKeepScreen(screen, "ILI9341");
  for (int seconds = 20; seconds >= 9; seconds--) ui::drawKeepScreenSeconds(screen, seconds);
  save(screen, "20-keep-screen");
  return 0;
}
