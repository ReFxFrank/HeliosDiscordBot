#include "fd_model.h"

#include <ArduinoJson.h>

#include "fd_color.h"

namespace fd {

namespace {

const char* str(JsonVariantConst value) {
  return value.is<const char*>() ? value.as<const char*>() : nullptr;
}

bool parseInto(JsonDocument& doc, const char* json, size_t length) {
  if (!json || length == 0) return false;
  const DeserializationError error = deserializeJson(doc, json, length);
  return !error && doc.is<JsonObjectConst>();
}

bool kindFrom(JsonVariantConst value, DeviceKind& out) {
  const char* kind = str(value);
  if (!kind) return false;
  const std::string text(kind);
  if (text == "streamer") {
    out = DeviceKind::Streamer;
    return true;
  }
  if (text == "mods") {
    out = DeviceKind::Mods;
    return true;
  }
  return false;
}

bool idChar(char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; }

}  // namespace

std::string asciiText(const char* text, size_t max) {
  std::string out;
  if (!text) return out;
  bool space = false;
  for (const char* p = text; *p; ++p) {
    const unsigned char c = static_cast<unsigned char>(*p);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
      space = !out.empty();
      continue;
    }
    if (c < 0x20 || c > 0x7e) continue;
    if (space) {
      if (out.size() + 1 >= max) break;
      out.push_back(' ');
      space = false;
    }
    if (out.size() >= max) break;
    out.push_back(static_cast<char>(c));
  }
  while (!out.empty() && out.back() == ' ') out.pop_back();
  return out;
}

bool isButtonId(const std::string& id) {
  if (id.empty() || id.size() > kButtonIdMax) return false;
  for (char c : id)
    if (!idChar(c)) return false;
  return true;
}

bool isPressId(const std::string& id) {
  if (id.size() < 8 || id.size() > 40) return false;
  for (char c : id)
    if (!idChar(c)) return false;
  return true;
}

bool isRev(const std::string& rev) {
  if (rev.size() != 14) return false;
  for (char c : rev)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

Lit litFromCode(const char* code) {
  if (!code || !*code) return Lit::None;
  const std::string c(code);
  if (c == "on_air") return Lit::OnAir;
  if (c == "muted") return Lit::Muted;
  if (c == "unmuted") return Lit::Unmuted;
  if (c == "live") return Lit::Live;
  if (c == "offline") return Lit::Offline;
  if (c == "shown") return Lit::Shown;
  if (c == "hidden") return Lit::Hidden;
  if (c == "playing") return Lit::Playing;
  if (c == "paused") return Lit::Paused;
  return Lit::Other;
}

std::string litWord(Lit lit, const char* code) {
  switch (lit) {
    case Lit::None: return "";
    case Lit::OnAir: return "On air";
    case Lit::Muted: return "Muted";
    case Lit::Unmuted: return "On";
    case Lit::Live: return "Live";
    case Lit::Offline: return "Offline";
    case Lit::Shown: return "Shown";
    case Lit::Hidden: return "Hidden";
    case Lit::Playing: return "Playing";
    case Lit::Paused: return "Paused";
    case Lit::Other: break;
  }
  std::string word = asciiText(code, 12);
  for (char& c : word)
    if (c == '_' || c == '-') c = ' ';
  if (!word.empty() && word[0] >= 'a' && word[0] <= 'z') word[0] = static_cast<char>(word[0] - 'a' + 'A');
  return word;
}

bool litOn(Lit lit) {
  return lit == Lit::OnAir || lit == Lit::Muted || lit == Lit::Live || lit == Lit::Shown || lit == Lit::Playing;
}

bool litAlert(Lit lit) { return lit == Lit::Muted || lit == Lit::Live; }

Tone toneFromText(const char* tone) {
  if (!tone) return Tone::Unknown;
  const std::string t(tone);
  if (t == "good") return Tone::Good;
  if (t == "warn") return Tone::Warn;
  if (t == "bad") return Tone::Bad;
  return Tone::Unknown;
}

LitState Status::litFor(const std::string& buttonId) const {
  for (const auto& entry : lit)
    if (entry.first == buttonId) return entry.second;
  return LitState{};
}

bool parseHello(const char* json, size_t length, Hello& out) {
  out = Hello{};
  JsonDocument doc;
  if (!parseInto(doc, json, length)) return false;
  if (doc["ok"] != true) return false;
  Hello hello;
  if (!kindFrom(doc["kind"], hello.kind)) return false;
  hello.name = asciiText(str(doc["name"]), kNameMax);
  if (hello.name.empty()) hello.name = "Frog Deck";
  hello.channel = asciiText(str(doc["channel"]), 25);
  JsonVariantConst poll = doc["poll"];
  if (poll["status"].is<uint32_t>()) hello.pollStatusMs = poll["status"].as<uint32_t>();
  if (poll["deck"].is<uint32_t>()) hello.pollDeckMs = poll["deck"].as<uint32_t>();
  // The firmware clamps status to >= 1 s and deck to >= 10 s (API §5.1).
  if (hello.pollStatusMs < 1000) hello.pollStatusMs = 1000;
  if (hello.pollStatusMs > 60000) hello.pollStatusMs = 60000;
  if (hello.pollDeckMs < 10000) hello.pollDeckMs = 10000;
  if (hello.pollDeckMs > 600000) hello.pollDeckMs = 600000;
  hello.valid = true;
  out = hello;
  return true;
}

bool parseDeck(const char* json, size_t length, Deck& out) {
  out = Deck{};
  JsonDocument doc;
  if (!parseInto(doc, json, length)) return false;
  Deck deck;
  const char* rev = str(doc["rev"]);
  if (!rev || !isRev(rev)) return false;
  deck.rev = rev;
  if (!kindFrom(doc["kind"], deck.kind)) return false;
  deck.name = asciiText(str(doc["name"]), kNameMax);
  if (deck.name.empty()) deck.name = "Frog Deck";
  int columns = doc["columns"].is<int>() ? doc["columns"].as<int>() : 4;
  if (columns < kColumnsMin) columns = kColumnsMin;
  if (columns > kColumnsMax) columns = kColumnsMax;
  deck.columns = columns;
  deck.off = doc["off"] == true;
  JsonArrayConst buttons = doc["buttons"].as<JsonArrayConst>();
  if (buttons.isNull()) return false;
  size_t index = 0;
  for (JsonObjectConst entry : buttons) {
    if (deck.buttons.size() >= kButtonsMax) break;
    index++;
    const char* id = str(entry["id"]);
    if (!id || !isButtonId(id)) continue;
    Button button;
    button.id = id;
    button.label = asciiText(str(entry["label"]), kLabelMax);
    if (button.label.empty()) button.label = "Button " + std::to_string(index);
    const char* icon = str(entry["icon"]);
    button.icon = icon ? asciiText(icon, 24) : "";
    if (!parseHexColor(str(entry["color"]), button.color)) button.color = palette::creamFace;
    if (!parseHexColor(str(entry["edge"]), button.edge)) button.edge = palette::creamEdge;
    if (!parseHexColor(str(entry["ink"]), button.ink)) button.ink = palette::creamInk;
    button.confirm = entry["confirm"] == true;
    deck.buttons.push_back(std::move(button));
  }
  if (deck.off) deck.buttons.clear();
  deck.valid = true;
  out = std::move(deck);
  return true;
}

bool parseStatus(const char* json, size_t length, Status& out) {
  out = Status{};
  JsonDocument doc;
  if (!parseInto(doc, json, length)) return false;
  Status status;
  const char* rev = str(doc["rev"]);
  if (!rev || !isRev(rev)) return false;
  status.rev = rev;
  status.off = doc["off"] == true;
  status.overlay = doc["overlay"] == true;
  const char* app = str(doc["app"]);
  if (app && std::string(app) == "obs") status.app = App::Obs;
  else if (app && std::string(app) == "streamlabs") status.app = App::Streamlabs;
  status.connected = doc["connected"] == true;
  status.obs.tone = toneFromText(str(doc["obs"]["tone"]));
  status.obs.text = asciiText(str(doc["obs"]["text"]), kPillTextMax);
  status.vts.tone = toneFromText(str(doc["vts"]["tone"]));
  status.vts.text = asciiText(str(doc["vts"]["text"]), kPillTextMax);
  status.live = doc["live"] == true;
  status.scene = asciiText(str(doc["scene"]), kSceneMax);
  JsonObjectConst lit = doc["lit"].as<JsonObjectConst>();
  for (JsonPairConst pair : lit) {
    const std::string id(pair.key().c_str());
    if (!isButtonId(id) || status.lit.size() >= kButtonsMax) continue;
    const char* code = str(pair.value());
    LitState state;
    state.code = litFromCode(code);
    if (state.code == Lit::None) continue;
    state.word = litWord(state.code, code);
    status.lit.emplace_back(id, state);
  }
  JsonArrayConst answers = doc["answers"].as<JsonArrayConst>();
  for (JsonObjectConst entry : answers) {
    if (status.answers.size() >= kPendingMax) break;
    const char* pressId = str(entry["pressId"]);
    if (!pressId || !isPressId(pressId)) continue;
    Answer answer;
    answer.pressId = pressId;
    answer.ok = entry["ok"] == true;
    answer.message = asciiText(str(entry["message"]), kMessageMax);
    status.answers.push_back(std::move(answer));
  }
  status.valid = true;
  out = std::move(status);
  return true;
}

bool parsePress(const char* json, size_t length, PressResult& out) {
  out = PressResult{};
  JsonDocument doc;
  if (!parseInto(doc, json, length)) return false;
  if (!doc["ok"].is<bool>()) return false;
  PressResult result;
  result.ok = doc["ok"].as<bool>();
  result.message = asciiText(str(doc["message"]), kMessageMax);
  const char* pressId = str(doc["pressId"]);
  if (pressId && isPressId(pressId)) result.pressId = pressId;
  result.warn = doc["warn"] == true;
  result.needsConfirm = doc["needsConfirm"] == true;
  result.reason = asciiText(str(doc["reason"]), 20);
  if (result.message.empty()) result.message = result.ok ? "Sent." : "That didn't work.";
  result.valid = true;
  out = std::move(result);
  return true;
}

std::string parseErrorMessage(const char* json, size_t length) {
  JsonDocument doc;
  if (!parseInto(doc, json, length)) return "";
  return asciiText(str(doc["message"]), kMessageMax);
}

std::string helloBody(const char* fw, const char* driver) {
  JsonDocument doc;
  doc["fw"] = fw;
  doc["driver"] = driver;
  std::string out;
  serializeJson(doc, out);
  return out;
}

std::string statusBody(const std::vector<std::string>& pressIds) {
  JsonDocument doc;
  JsonArray ids = doc["ids"].to<JsonArray>();
  size_t count = 0;
  for (const auto& id : pressIds) {
    if (count >= kPendingMax) break;
    if (!isPressId(id)) continue;
    ids.add(id);
    count++;
  }
  std::string out;
  serializeJson(doc, out);
  return out;
}

std::string pressBody(const std::string& buttonId, bool confirm) {
  JsonDocument doc;
  doc["buttonId"] = buttonId;
  doc["confirm"] = confirm;
  std::string out;
  serializeJson(doc, out);
  return out;
}

}  // namespace fd
