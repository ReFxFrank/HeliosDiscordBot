#include "portal.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_random.h>

#include <algorithm>
#include <utility>
#include <vector>

#include "fd_layout.h"
#include "fd_link.h"
#include "fd_logic.h"
#include "fd_ui.h"
#include "fd_version.h"

#ifndef FD_ALLOW_HTTP
#define FD_ALLOW_HTTP 0
#endif

namespace portal {

namespace {

constexpr uint32_t kIdleRestartMs = 15UL * 60UL * 1000UL;

struct Network {
  std::string ssid;
  int rssi;
};

std::string escape(const std::string& text) {
  std::string out;
  out.reserve(text.size() + 8);
  for (char c : text) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      case '\'': out += "&#39;"; break;
      default: out += c;
    }
  }
  return out;
}

std::string trim(const std::string& text) {
  size_t start = 0;
  size_t end = text.size();
  while (start < end && static_cast<unsigned char>(text[start]) <= ' ') start++;
  while (end > start && static_cast<unsigned char>(text[end - 1]) <= ' ') end--;
  return text.substr(start, end - start);
}

uint32_t randomWord() { return esp_random(); }

std::vector<Network> scan() {
  std::vector<Network> networks;
  const int count = WiFi.scanNetworks(false, false);
  for (int i = 0; i < count; i++) {
    const std::string ssid = WiFi.SSID(i).c_str();
    if (ssid.empty()) continue;
    const int rssi = WiFi.RSSI(i);
    auto existing = std::find_if(networks.begin(), networks.end(), [&](const Network& n) { return n.ssid == ssid; });
    if (existing != networks.end()) {
      existing->rssi = std::max(existing->rssi, rssi);
      continue;
    }
    networks.push_back(Network{ssid, rssi});
  }
  WiFi.scanDelete();
  std::sort(networks.begin(), networks.end(), [](const Network& a, const Network& b) { return a.rssi > b.rssi; });
  if (networks.size() > 25) networks.resize(25);
  return networks;
}

const char* kStyle =
    "body{margin:0;background:#fbf3e4;color:#2b1a15;font:16px/1.45 system-ui,-apple-system,sans-serif}"
    "header{background:#a9cf8f;border-bottom:2px solid #3f6b36;padding:14px 18px;font-weight:700;font-size:20px}"
    "main{padding:6px 18px 28px;max-width:520px;margin:auto}"
    "label{display:block;font-weight:600;margin:18px 0 6px}"
    "select,input[type=text],input[type=password],textarea{width:100%;box-sizing:border-box;font:inherit;"
    "padding:10px;border:2px solid #4a2c24;border-radius:10px;background:#fffaf0;color:#2b1a15}"
    "textarea{height:88px;word-break:break-all}"
    ".hint{color:#7a5a4c;font-size:14px;margin:5px 0 0}"
    ".err{background:#fbd0c6;border:2px solid #c0392b;border-radius:10px;padding:10px 12px;margin-top:16px}"
    ".ok{background:#d9ecc9;border:2px solid #3f6b36;border-radius:10px;padding:12px;margin-top:16px}"
    ".opt{display:flex;gap:10px;align-items:center;margin:8px 0;font-weight:400}"
    ".opt input{width:20px;height:20px;margin:0}"
    "button{margin-top:24px;width:100%;padding:14px;font:inherit;font-weight:700;background:#7fb069;color:#fff;"
    "border:2px solid #3f6b36;border-bottom-width:5px;border-radius:14px}"
    "a{color:#3f6b36}";

std::string pageStart(const char* title) {
  std::string html =
      "<!doctype html><html lang=en><head><meta charset=utf-8>"
      "<meta name=viewport content=\"width=device-width,initial-scale=1\"><title>";
  html += title;
  html += "</title><style>";
  html += kStyle;
  html += "</style></head><body><header>&#x1F438; Frog Deck setup</header><main>";
  return html;
}

class Portal {
 public:
  Portal(board::Display& display, const store::Settings& current, const std::string& note)
      : display_(display), current_(current), note_(note), server_(80) {}

  [[noreturn]] void run() {
    uint8_t mac[6] = {0};
    WiFi.macAddress(mac);
    apName_ = fd::apName(mac);

    WiFi.disconnect(true, false);
    // The radio first: esp_random() is only truly random while Wi-Fi (RF) is
    // on, and on first boot nothing has switched it on yet. The scan runs
    // before the setup Wi-Fi opens, so it doesn't hop channels under a phone.
    WiFi.mode(WIFI_STA);
    delay(100);
    networks_ = scan();
    apPassword_ = fd::apPassword(randomWord);
    WiFi.mode(WIFI_AP_STA);
    delay(100);
    WiFi.softAP(apName_.c_str(), apPassword_.c_str());
    delay(200);
    const IPAddress ip = WiFi.softAPIP();
    dns_.setErrorReplyCode(DNSReplyCode::NoError);
    dns_.start(53, "*", ip);
    routes();
    server_.begin();
    Serial.printf("[setup] Wi-Fi %s is open\n", apName_.c_str());

    drawScreen();
    lastActivity_ = millis();
    bool touching = false;
    for (;;) {
      dns_.processNextRequest();
      server_.handleClient();
      if (saved_ && millis() - savedAt_ > 1500) restart();
      int32_t x = 0;
      int32_t y = 0;
      const bool touch = display_.getTouch(&x, &y) > 0;
      if (touch && !touching && canCancel() && fd::ui::setupCancelRect().contains(x, y)) {
        fd::ui::drawFullMessage(display_, "Cancelled", "Restarting with the saved settings...");
        delay(800);
        restart();
      }
      touching = touch;
      // Set up before and left alone: go back to the saved settings after a while.
      if (canCancel() && !saved_ && millis() - lastActivity_ > kIdleRestartMs) restart();
      delay(2);
    }
  }

 private:
  bool canCancel() const { return !current_.ssid.empty() && !current_.link.empty(); }

  [[noreturn]] void restart() {
    server_.stop();
    dns_.stop();
    WiFi.softAPdisconnect(true);
    delay(100);
    ESP.restart();
    for (;;) delay(1000);
  }

  void drawScreen() {
    fd::ui::SetupModel model;
    model.apName = apName_;
    model.apPassword = apPassword_;
    model.qr = fd::wifiQr(apName_, apPassword_);
    model.note = !note_.empty() ? note_ : current_.ssid.empty() ? "" : "Saved Wi-Fi: " + current_.ssid;
    model.canCancel = canCancel();
    fd::ui::drawSetup(display_, model);
  }

  void routes() {
    server_.on("/", HTTP_GET, [this]() { sendForm("", ""); });
    server_.on("/scan", HTTP_GET, [this]() {
      networks_ = scan();
      redirect();
    });
    server_.on("/save", HTTP_POST, [this]() { save(); });
    // Phones and laptops probe these to find a captive portal.
    for (const char* path : {"/generate_204", "/gen_204", "/hotspot-detect.html", "/library/test/success.html",
                             "/connecttest.txt", "/ncsi.txt", "/redirect", "/canonical.html", "/success.txt",
                             "/fwlink"}) {
      server_.on(path, [this]() { redirect(); });
    }
    server_.onNotFound([this]() { redirect(); });
  }

  void redirect() {
    lastActivity_ = millis();
    server_.sendHeader("Location", "http://192.168.4.1/", true);
    server_.sendHeader("Cache-Control", "no-store");
    server_.send(302, "text/plain", "");
  }

  void send(const std::string& html) {
    lastActivity_ = millis();
    server_.sendHeader("Cache-Control", "no-store");
    server_.send(200, "text/html; charset=utf-8", html.c_str());
  }

  std::string arg(const char* name) { return std::string(server_.arg(name).c_str()); }

  void sendForm(const std::string& error, const std::string& typedLink) {
    const std::string selected = error.empty() ? current_.ssid : arg("ssid") == "__other" ? "" : arg("ssid");
    std::string html = pageStart("Frog Deck setup");
    if (!error.empty()) html += "<div class=err>" + escape(error) + "</div>";
    html += "<form method=post action=/save>";

    html += "<label for=ssid>Wi-Fi network</label>"
            "<select id=ssid name=ssid onchange=\"o.hidden=this.value!='__other'\">";
    bool found = false;
    for (const Network& network : networks_) {
      const bool isSelected = network.ssid == selected;
      found = found || isSelected;
      html += "<option value=\"" + escape(network.ssid) + "\"" + (isSelected ? " selected" : "") + ">" +
              escape(network.ssid) + " (" + fd::signalWords(network.rssi) + ")</option>";
    }
    if (!selected.empty() && !found) {
      html += "<option value=\"" + escape(selected) + "\" selected>" + escape(selected) + " (not found)</option>";
    }
    html += "<option value=__other>Other (hidden network)...</option></select>"
            "<input id=o name=ssid_other type=text hidden placeholder=\"Network name\" maxlength=32>"
            "<p class=hint><a href=/scan>Scan again</a></p>";

    html += "<label for=pass>Wi-Fi password</label>"
            "<input id=pass name=pass type=password autocomplete=off maxlength=63";
    if (!current_.pass.empty()) html += " placeholder=\"Leave empty to keep the saved one\"";
    html += "><label class=opt><input type=checkbox onchange=\"pass.type=this.checked?'text':'password'\">"
            "Show password</label>";

    html += "<label for=link>Device link</label>"
            "<textarea id=link name=link autocapitalize=off autocomplete=off autocorrect=off spellcheck=false "
            "placeholder=\"https://thesleepyfroggo.com/api/deck-device/...\">" +
            escape(typedLink) + "</textarea>";
    html += "<p class=hint>On the dashboard: Frog Deck page, Devices card, Copy.";
    fd::Link saved;
    if (fd::parseLink(current_.link, saved, FD_ALLOW_HTTP)) {
      html += " Saved: " + escape(fd::maskLink(saved)) + " (leave empty to keep it).";
    }
    html += "</p>";

    const board::Driver driver = error.empty() ? current_.driver : board::driverFromStore(arg("driver").c_str());
    const auto radio = [&](board::Driver value, const char* text) {
      html += "<label class=opt><input type=radio name=driver value=";
      html += board::driverStore(value);
      if (value == driver) html += " checked";
      html += "> ";
      html += text;
      html += "</label>";
    };
    html += "<label>Screen type</label>";
    radio(board::Driver::St7789Cyd2Usb, "ST7789 (most 2-USB boards)");
    radio(board::Driver::Ili9341, "ILI9341");
    radio(board::Driver::St7789Native, "ST7789, other setup");
    html += "<p class=hint>Keep ST7789 unless the colours look wrong.</p>";
    const bool flip = error.empty() ? current_.flip : arg("flip") == "1";
    html += std::string("<label class=opt><input type=checkbox name=flip value=1") + (flip ? " checked" : "") +
            "> Flip the screen 180&deg;</label>";
    const bool recalibrate = error.empty() ? false : arg("recal") == "1";
    html += std::string("<label class=opt><input type=checkbox name=recal value=1") + (recalibrate ? " checked" : "") +
            "> Redo the touch setup (corner taps) after the restart</label>"
            "<p class=hint>Tick it if taps land in the wrong place on the deck.</p>";
    html += "<button>Save</button></form></main></body></html>";
    send(html);
  }

  void save() {
    std::string ssid = trim(arg("ssid"));
    if (ssid == "__other") ssid = trim(arg("ssid_other"));
    std::string pass = arg("pass");
    const std::string typedLink = trim(arg("link"));
    if (ssid.empty() || ssid.size() > 32) {
      sendForm("Pick your Wi-Fi network (or type its name under Other).", typedLink);
      return;
    }
    if (pass.empty() && ssid == current_.ssid) pass = current_.pass;
    if (!pass.empty() && (pass.size() < 8 || pass.size() > 63)) {
      sendForm("Wi-Fi passwords are 8 to 63 characters. Check it and try again.", typedLink);
      return;
    }
    std::string link = typedLink;
    fd::Link parsed;
    if (link.empty()) {
      if (!fd::parseLink(current_.link, parsed, FD_ALLOW_HTTP)) {
        sendForm("Paste the device link from the dashboard (Frog Deck page, Devices card, Copy).", typedLink);
        return;
      }
      link = current_.link;
    } else if (!fd::parseLink(link, parsed, FD_ALLOW_HTTP)) {
      sendForm("That isn't a Frog Deck device link. Copy it again from the Devices card on the dashboard: it "
               "starts with https:// and has /api/deck-device/ in it.",
               typedLink);
      return;
    }
    const board::Driver driver = board::driverFromStore(arg("driver").c_str());
    const bool flip = arg("flip") == "1";
    store::saveSetup(ssid, pass, trim(link), driver, flip);
    // No calibration saved: the restart begins with the corner taps.
    if (arg("recal") == "1") store::clearCalibration();
    saved_ = true;
    savedAt_ = millis();
    std::string html = pageStart("Saved");
    html += "<div class=ok><b>Saved!</b> Your Frog Deck is restarting and joining <b>" + escape(ssid) +
            "</b>. You can close this page and go back to your home Wi-Fi.</div>"
            "<p class=hint>If the device says the Wi-Fi password is wrong or the link doesn't work, hold the "
            "gear on its screen for 5 seconds, then tap Set up Wi-Fi &amp; link.</p></main></body></html>";
    send(html);
    fd::ui::drawFullMessage(display_, "Saved!", "Restarting and joining " + ssid + "...");
  }

  board::Display& display_;
  store::Settings current_;
  std::string note_;
  WebServer server_;
  DNSServer dns_;
  std::string apName_;
  std::string apPassword_;
  std::vector<Network> networks_;
  bool saved_ = false;
  uint32_t savedAt_ = 0;
  uint32_t lastActivity_ = 0;
};

}  // namespace

void run(board::Display& display, const store::Settings& current, const std::string& note) {
  static Portal* portal = new Portal(display, current, note);
  portal->run();
}

}  // namespace portal
