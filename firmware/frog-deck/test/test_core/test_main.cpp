// Host-side unit tests for lib/frogdeck_core: `pio test -e native`
// (node build.mjs --test runs them in Docker). The JSON examples are the ones
// in docs/plans/FROG-DECK-DEVICE-API.md §5.
#include <unity.h>

#include <cstring>
#include <string>

#include "fd_color.h"
#include "fd_layout.h"
#include "fd_link.h"
#include "fd_logic.h"
#include "fd_model.h"
#include "fd_update.h"
#include "fd_version.h"

using namespace fd;

void setUp() {}
void tearDown() {}

static const char* kKey = "123456789012345678-k3v9q2m7xa-Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5wxyz";

// A fixed-width "font": 7 px per character.
static int measure7(const std::string& text) { return static_cast<int>(text.size()) * 7; }

static bool parseDeckText(const char* json, Deck& deck) { return parseDeck(json, std::strlen(json), deck); }
static bool parseStatusText(const char* json, Status& status) {
  return parseStatus(json, std::strlen(json), status);
}
static bool parsePressText(const char* json, PressResult& press) {
  return parsePress(json, std::strlen(json), press);
}

// ── Version ─────────────────────────────────────────────────────────────────

void test_version_is_semver() {
  const std::string v = FW_VERSION;
  int dots = 0;
  for (char c : v) {
    if (c == '.') dots++;
    else TEST_ASSERT_TRUE(c >= '0' && c <= '9');
  }
  TEST_ASSERT_EQUAL(2, dots);
}

// ── Colours ─────────────────────────────────────────────────────────────────

void test_hex_colors() {
  uint32_t c = 0;
  TEST_ASSERT_TRUE(parseHexColor("#a9cf8f", c));
  TEST_ASSERT_EQUAL_HEX32(0xa9cf8f, c);
  TEST_ASSERT_TRUE(parseHexColor("#FFFAF0", c));
  TEST_ASSERT_EQUAL_HEX32(0xfffaf0, c);
  TEST_ASSERT_FALSE(parseHexColor("a9cf8f", c));
  TEST_ASSERT_FALSE(parseHexColor("#a9cf8", c));
  TEST_ASSERT_FALSE(parseHexColor("#a9cf8f0", c));
  TEST_ASSERT_FALSE(parseHexColor("#a9cg8f", c));
  TEST_ASSERT_FALSE(parseHexColor(nullptr, c));
}

void test_blend() {
  TEST_ASSERT_EQUAL_HEX32(0x000000, blend(0x000000, 0xffffff, 0));
  TEST_ASSERT_EQUAL_HEX32(0xffffff, blend(0x000000, 0xffffff, 255));
  TEST_ASSERT_EQUAL_HEX32(0x808080, blend(0x000000, 0xffffff, 128));
  TEST_ASSERT_EQUAL_HEX32(0x4a2c24, blend(0xfbf1de, 0x4a2c24, 255));
  TEST_ASSERT_TRUE(luminance(0xffffff) > 250);
  TEST_ASSERT_TRUE(luminance(0x000000) < 5);
}

// ── hello ───────────────────────────────────────────────────────────────────

void test_hello_parses() {
  const char* json =
      R"({"ok":true,"name":"Desk deck","kind":"streamer","channel":"thesleepyfroggo","poll":{"status":2000,"deck":30000}})";
  Hello hello;
  TEST_ASSERT_TRUE(parseHello(json, std::strlen(json), hello));
  TEST_ASSERT_TRUE(hello.valid);
  TEST_ASSERT_EQUAL_STRING("Desk deck", hello.name.c_str());
  TEST_ASSERT_TRUE(hello.kind == DeviceKind::Streamer);
  TEST_ASSERT_EQUAL_STRING("thesleepyfroggo", hello.channel.c_str());
  TEST_ASSERT_EQUAL_UINT32(2000, hello.pollStatusMs);
  TEST_ASSERT_EQUAL_UINT32(30000, hello.pollDeckMs);
}

void test_hello_clamps_poll_and_null_channel() {
  const char* json = R"({"ok":true,"name":"Mod deck","kind":"mods","channel":null,"poll":{"status":10,"deck":5}})";
  Hello hello;
  TEST_ASSERT_TRUE(parseHello(json, std::strlen(json), hello));
  TEST_ASSERT_TRUE(hello.kind == DeviceKind::Mods);
  TEST_ASSERT_EQUAL_STRING("", hello.channel.c_str());
  TEST_ASSERT_EQUAL_UINT32(1000, hello.pollStatusMs);
  TEST_ASSERT_EQUAL_UINT32(10000, hello.pollDeckMs);
}

void test_hello_rejects_bad() {
  Hello hello;
  const char* notOk = R"({"ok":false,"reason":"invalid","message":"x"})";
  TEST_ASSERT_FALSE(parseHello(notOk, std::strlen(notOk), hello));
  const char* badKind = R"({"ok":true,"name":"x","kind":"admin","channel":null,"poll":{"status":2000,"deck":30000}})";
  TEST_ASSERT_FALSE(parseHello(badKind, std::strlen(badKind), hello));
  TEST_ASSERT_FALSE(parseHello("", 0, hello));
  TEST_ASSERT_FALSE(parseHello("not json", 8, hello));
  TEST_ASSERT_FALSE(hello.valid);
}

// ── deck ────────────────────────────────────────────────────────────────────

static const char* kDeckJson = R"({
  "rev": "0f3a9c51e2b7d4",
  "name": "Desk deck",
  "kind": "streamer",
  "columns": 4,
  "buttons": [
    { "id": "deck-chat", "label": "Just Chatting", "icon": "monitor", "emoji": null,
      "color": "#a9cf8f", "edge": "#6f9e5d", "ink": "#2f3f22", "confirm": false },
    { "id": "deck-mic",  "label": "Mic", "icon": "mic-off", "emoji": null,
      "color": "#fbf1de", "edge": "#d8c29d", "ink": "#4a2c24", "confirm": false },
    { "id": "deck-frog", "label": "Ribbit", "icon": null, "emoji": "🐸",
      "color": "#1b2a4a", "edge": "#131e35", "ink": "#fffaf0", "confirm": false },
    { "id": "deck-end",  "label": "End Stream", "icon": "power", "emoji": null,
      "color": "#f4b9c4", "edge": "#c9848f", "ink": "#4a2c24", "confirm": true }
  ]
})";

void test_deck_parses_the_doc_example() {
  Deck deck;
  TEST_ASSERT_TRUE(parseDeckText(kDeckJson, deck));
  TEST_ASSERT_TRUE(deck.valid);
  TEST_ASSERT_EQUAL_STRING("0f3a9c51e2b7d4", deck.rev.c_str());
  TEST_ASSERT_EQUAL_STRING("Desk deck", deck.name.c_str());
  TEST_ASSERT_EQUAL(4, deck.columns);
  TEST_ASSERT_FALSE(deck.off);
  TEST_ASSERT_EQUAL(4, static_cast<int>(deck.buttons.size()));
  const Button& chat = deck.buttons[0];
  TEST_ASSERT_EQUAL_STRING("deck-chat", chat.id.c_str());
  TEST_ASSERT_EQUAL_STRING("Just Chatting", chat.label.c_str());
  TEST_ASSERT_EQUAL_STRING("monitor", chat.icon.c_str());
  TEST_ASSERT_EQUAL_HEX32(0xa9cf8f, chat.color);
  TEST_ASSERT_EQUAL_HEX32(0x6f9e5d, chat.edge);
  TEST_ASSERT_EQUAL_HEX32(0x2f3f22, chat.ink);
  TEST_ASSERT_FALSE(chat.confirm);
  TEST_ASSERT_EQUAL_STRING("", deck.buttons[2].icon.c_str());  // emoji: label alone
  TEST_ASSERT_TRUE(deck.buttons[3].confirm);
}

void test_deck_off_and_mods() {
  const char* json =
      R"({ "rev": "5be0c2a7f13d90", "name": "Mod deck", "kind": "mods", "columns": 4, "off": true, "buttons": [] })";
  Deck deck;
  TEST_ASSERT_TRUE(parseDeckText(json, deck));
  TEST_ASSERT_TRUE(deck.off);
  TEST_ASSERT_TRUE(deck.kind == DeviceKind::Mods);
  TEST_ASSERT_EQUAL(0, static_cast<int>(deck.buttons.size()));
}

void test_deck_sanitises() {
  // Bad colours fall back to cream, bad ids are skipped, columns are clamped,
  // labels are ASCII and an empty one becomes "Button <n>", unknown fields are ignored.
  const char* json = R"({"rev":"00000000000001","name":"","kind":"streamer","columns":9,"future":1,
    "buttons":[
      {"id":"Bad Id","label":"x","icon":null,"emoji":null,"color":"#000000","edge":"#000000","ink":"#ffffff","confirm":false},
      {"id":"ok-1","label":"  Café   time — now  ","icon":"star","emoji":null,"color":"red","edge":"#zzzzzz","ink":null,"confirm":"yes","more":true},
      {"id":"ok-2","label":"🐸","icon":null,"emoji":"🐸","color":"#a9cf8f","edge":"#6f9e5d","ink":"#2f3f22","confirm":false}
    ]})";
  Deck deck;
  TEST_ASSERT_TRUE(parseDeckText(json, deck));
  TEST_ASSERT_EQUAL_STRING("Frog Deck", deck.name.c_str());
  TEST_ASSERT_EQUAL(6, deck.columns);
  TEST_ASSERT_EQUAL(2, static_cast<int>(deck.buttons.size()));
  const Button& one = deck.buttons[0];
  TEST_ASSERT_EQUAL_STRING("ok-1", one.id.c_str());
  TEST_ASSERT_EQUAL_STRING("Caf time now", one.label.c_str());
  TEST_ASSERT_EQUAL_HEX32(palette::creamFace, one.color);
  TEST_ASSERT_EQUAL_HEX32(palette::creamEdge, one.edge);
  TEST_ASSERT_EQUAL_HEX32(palette::creamInk, one.ink);
  TEST_ASSERT_FALSE(one.confirm);
  TEST_ASSERT_EQUAL_STRING("Button 3", deck.buttons[1].label.c_str());
}

void test_deck_rejects_bad() {
  Deck deck;
  TEST_ASSERT_FALSE(parseDeckText(R"({"rev":"xyz","name":"a","kind":"streamer","columns":4,"buttons":[]})", deck));
  TEST_ASSERT_FALSE(parseDeckText(R"({"rev":"0f3a9c51e2b7d4","name":"a","kind":"streamer","columns":4})", deck));
  TEST_ASSERT_FALSE(parseDeckText(R"([1,2,3])", deck));
  TEST_ASSERT_FALSE(deck.valid);
}

void test_deck_caps_buttons() {
  std::string json = R"({"rev":"0f3a9c51e2b7d4","name":"a","kind":"streamer","columns":4,"buttons":[)";
  for (int i = 0; i < 40; i++) {
    if (i) json += ",";
    json += R"({"id":"b)" + std::to_string(i) +
            R"(","label":"B","icon":"star","emoji":null,"color":"#a9cf8f","edge":"#6f9e5d","ink":"#2f3f22","confirm":false})";
  }
  json += "]}";
  Deck deck;
  TEST_ASSERT_TRUE(parseDeck(json.c_str(), json.size(), deck));
  TEST_ASSERT_EQUAL(32, static_cast<int>(deck.buttons.size()));
}

// ── status ──────────────────────────────────────────────────────────────────

void test_status_parses_the_doc_example() {
  const char* json = R"({
    "rev": "0f3a9c51e2b7d4", "overlay": true, "app": "streamlabs", "connected": true,
    "obs": { "tone": "good", "text": "Streamlabs" },
    "vts": { "tone": "good", "text": "VTube Studio" },
    "live": true, "scene": "Just Chatting",
    "lit": { "deck-chat": "on_air", "deck-mic": "unmuted", "deck-end": "live", "deck-x": "cool_down" },
    "answers": [ { "pressId": "3f1c2a9e-1111-4222-8333-944455556666", "ok": true, "message": "Switched to Just Chatting." } ]
  })";
  Status status;
  TEST_ASSERT_TRUE(parseStatusText(json, status));
  TEST_ASSERT_TRUE(status.overlay);
  TEST_ASSERT_TRUE(status.app == App::Streamlabs);
  TEST_ASSERT_TRUE(status.connected);
  TEST_ASSERT_TRUE(status.obs.tone == Tone::Good);
  TEST_ASSERT_EQUAL_STRING("VTube Studio", status.vts.text.c_str());
  TEST_ASSERT_TRUE(status.live);
  TEST_ASSERT_EQUAL_STRING("Just Chatting", status.scene.c_str());
  TEST_ASSERT_TRUE(status.litFor("deck-chat").code == Lit::OnAir);
  TEST_ASSERT_EQUAL_STRING("On air", status.litFor("deck-chat").word.c_str());
  TEST_ASSERT_TRUE(status.litFor("deck-mic").code == Lit::Unmuted);
  TEST_ASSERT_EQUAL_STRING("On", status.litFor("deck-mic").word.c_str());
  TEST_ASSERT_TRUE(status.litFor("deck-end").code == Lit::Live);
  TEST_ASSERT_TRUE(status.litFor("deck-frog").code == Lit::None);
  // An unknown code is drawn as a badge with no ring (API §5.3).
  const LitState other = status.litFor("deck-x");
  TEST_ASSERT_TRUE(other.code == Lit::Other);
  TEST_ASSERT_EQUAL_STRING("Cool down", other.word.c_str());
  TEST_ASSERT_FALSE(litOn(other.code));
  TEST_ASSERT_EQUAL(1, static_cast<int>(status.answers.size()));
  TEST_ASSERT_EQUAL_STRING("3f1c2a9e-1111-4222-8333-944455556666", status.answers[0].pressId.c_str());
  TEST_ASSERT_TRUE(status.answers[0].ok);
}

void test_status_off_and_nulls() {
  const char* json = R"({"rev":"5be0c2a7f13d90","off":true,"overlay":false,"app":null,"connected":false,
    "obs":{"tone":"bad","text":"Overlay closed"},"vts":{"tone":"warn","text":"VTS off"},
    "live":false,"scene":null,"lit":{},"answers":[]})";
  Status status;
  TEST_ASSERT_TRUE(parseStatusText(json, status));
  TEST_ASSERT_TRUE(status.off);
  TEST_ASSERT_TRUE(status.app == App::None);
  TEST_ASSERT_TRUE(status.obs.tone == Tone::Bad);
  TEST_ASSERT_TRUE(status.vts.tone == Tone::Warn);
  TEST_ASSERT_EQUAL_STRING("", status.scene.c_str());
  TEST_ASSERT_EQUAL(0, static_cast<int>(status.lit.size()));
}

void test_lit_rings() {
  TEST_ASSERT_TRUE(litOn(Lit::OnAir));
  TEST_ASSERT_TRUE(litOn(Lit::Muted));
  TEST_ASSERT_TRUE(litOn(Lit::Live));
  TEST_ASSERT_TRUE(litOn(Lit::Shown));
  TEST_ASSERT_TRUE(litOn(Lit::Playing));
  TEST_ASSERT_FALSE(litOn(Lit::Unmuted));
  TEST_ASSERT_FALSE(litOn(Lit::Offline));
  TEST_ASSERT_FALSE(litOn(Lit::Hidden));
  TEST_ASSERT_FALSE(litOn(Lit::Paused));
  TEST_ASSERT_TRUE(litAlert(Lit::Muted));
  TEST_ASSERT_TRUE(litAlert(Lit::Live));
  TEST_ASSERT_FALSE(litAlert(Lit::OnAir));
  TEST_ASSERT_EQUAL_STRING("Playing", litWord(litFromCode("playing"), "playing").c_str());
  TEST_ASSERT_EQUAL_STRING("Paused", litWord(litFromCode("paused"), "paused").c_str());
  TEST_ASSERT_EQUAL_STRING("Shown", litWord(litFromCode("shown"), "shown").c_str());
  TEST_ASSERT_EQUAL_STRING("Hidden", litWord(litFromCode("hidden"), "hidden").c_str());
  TEST_ASSERT_EQUAL_STRING("Offline", litWord(litFromCode("offline"), "offline").c_str());
  TEST_ASSERT_EQUAL_STRING("Muted", litWord(litFromCode("muted"), "muted").c_str());
}

// ── press ───────────────────────────────────────────────────────────────────

void test_press_responses() {
  PressResult press;
  TEST_ASSERT_TRUE(parsePressText(
      R"({ "ok": true, "message": "Sent to Streamlabs.", "pressId": "3f1c2a9e-1111-4222-8333-944455556666" })", press));
  TEST_ASSERT_TRUE(press.ok);
  TEST_ASSERT_EQUAL_STRING("3f1c2a9e-1111-4222-8333-944455556666", press.pressId.c_str());
  TEST_ASSERT_FALSE(press.warn);

  TEST_ASSERT_TRUE(parsePressText(
      R"({ "ok": true, "message": "Sent, but the Bonk overlay isn't open in OBS or Streamlabs, so nothing will happen.", "warn": true })",
      press));
  TEST_ASSERT_TRUE(press.warn);
  TEST_ASSERT_EQUAL_STRING("", press.pressId.c_str());

  TEST_ASSERT_TRUE(parsePressText(
      R"({ "ok": false, "message": "Tap again to end the stream.", "needsConfirm": true, "reason": "confirm" })", press));
  TEST_ASSERT_FALSE(press.ok);
  TEST_ASSERT_TRUE(press.needsConfirm);
  TEST_ASSERT_EQUAL_STRING("confirm", press.reason.c_str());

  TEST_ASSERT_TRUE(parsePressText(
      R"({ "ok": false, "message": "That button isn't on the deck any more.", "reason": "gone" })", press));
  TEST_ASSERT_EQUAL_STRING("gone", press.reason.c_str());

  TEST_ASSERT_FALSE(parsePressText(R"({"message":"no ok"})", press));
}

void test_error_message() {
  const char* json = R"({"ok":false,"reason":"rate_limited","message":"Slow down."})";
  TEST_ASSERT_EQUAL_STRING("Slow down.", parseErrorMessage(json, std::strlen(json)).c_str());
  TEST_ASSERT_EQUAL_STRING("", parseErrorMessage("", 0).c_str());
}

// ── Request bodies ──────────────────────────────────────────────────────────

void test_request_bodies() {
  TEST_ASSERT_EQUAL_STRING(R"({"fw":"1.0.0","driver":"st7789"})", helloBody("1.0.0", "st7789").c_str());
  TEST_ASSERT_EQUAL_STRING(R"({"ids":[]})", statusBody({}).c_str());
  TEST_ASSERT_EQUAL_STRING(R"({"ids":["3f1c2a9e-1111-4222-8333-944455556666"]})",
                           statusBody({"3f1c2a9e-1111-4222-8333-944455556666", "BAD ID"}).c_str());
  std::vector<std::string> many;
  for (int i = 0; i < 12; i++) many.push_back("press-id-" + std::to_string(i));
  const std::string body = statusBody(many);
  TEST_ASSERT_NOT_NULL(std::strstr(body.c_str(), "press-id-7"));
  TEST_ASSERT_NULL(std::strstr(body.c_str(), "press-id-8"));
  TEST_ASSERT_EQUAL_STRING(R"({"buttonId":"deck-end","confirm":true})", pressBody("deck-end", true).c_str());
  TEST_ASSERT_EQUAL_STRING(R"({"buttonId":"deck-mic","confirm":false})", pressBody("deck-mic", false).c_str());
}

// ── Text ────────────────────────────────────────────────────────────────────

void test_ascii_text() {
  TEST_ASSERT_EQUAL_STRING("Hello there", asciiText("  Hello \n\t there  ", 40).c_str());
  TEST_ASSERT_EQUAL_STRING("abc", asciiText("abcdef", 3).c_str());
  TEST_ASSERT_EQUAL_STRING("ab c", asciiText("ab cd", 4).c_str());
  TEST_ASSERT_EQUAL_STRING("ab", asciiText("ab cd", 3).c_str());
  TEST_ASSERT_EQUAL_STRING("", asciiText(nullptr, 4).c_str());
  TEST_ASSERT_EQUAL_STRING("Caf", asciiText("Caf\xc3\xa9", 10).c_str());
}

// ── Links ───────────────────────────────────────────────────────────────────

void test_link_parses() {
  Link link;
  const std::string url = std::string("https://thesleepyfroggo.com/api/deck-device/") + kKey;
  TEST_ASSERT_TRUE(parseLink(url, link, false));
  TEST_ASSERT_TRUE(link.https);
  TEST_ASSERT_EQUAL_STRING("thesleepyfroggo.com", link.host.c_str());
  TEST_ASSERT_EQUAL(443, link.port);
  TEST_ASSERT_EQUAL_STRING("123456789012345678", link.guildId.c_str());
  TEST_ASSERT_EQUAL_STRING("k3v9q2m7xa", link.deviceId.c_str());
  TEST_ASSERT_EQUAL_STRING("Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5wxyz", link.token.c_str());
  TEST_ASSERT_EQUAL_STRING("https://thesleepyfroggo.com", link.origin().c_str());
  TEST_ASSERT_EQUAL_STRING((url + "/status").c_str(), link.endpointUrl("status").c_str());
  TEST_ASSERT_EQUAL_STRING("thesleepyfroggo.com/...wxyz", maskLink(link).c_str());
  // Whitespace around it, a trailing slash, an upper-case scheme and host, a port.
  TEST_ASSERT_TRUE(parseLink("  " + url + "/\n", link, false));
  TEST_ASSERT_TRUE(parseLink(std::string("HTTPS://TheSleepyFroggo.com:8443/api/deck-device/") + kKey, link, false));
  TEST_ASSERT_EQUAL_STRING("thesleepyfroggo.com", link.host.c_str());
  TEST_ASSERT_EQUAL(8443, link.port);
  TEST_ASSERT_EQUAL_STRING("https://thesleepyfroggo.com:8443", link.origin().c_str());
}

void test_token_may_contain_dashes() {
  Link link;
  const std::string key = "12345678901234567890-abcdefghij-a-b_c-d-e-f-g-h-i-j-k-l-m-n-o-p-";
  TEST_ASSERT_EQUAL(20 + 1 + 10 + 1 + 32, static_cast<int>(key.size()));
  TEST_ASSERT_TRUE(parseKey(key, link));
  TEST_ASSERT_EQUAL_STRING("12345678901234567890", link.guildId.c_str());
  TEST_ASSERT_EQUAL_STRING("abcdefghij", link.deviceId.c_str());
  TEST_ASSERT_EQUAL_STRING("a-b_c-d-e-f-g-h-i-j-k-l-m-n-o-p-", link.token.c_str());
}

void test_link_rejects() {
  Link link;
  const std::string tail = std::string("/api/deck-device/") + kKey;
  TEST_ASSERT_FALSE(parseLink("http://thesleepyfroggo.com" + tail, link, false));
  TEST_ASSERT_TRUE(parseLink("http://192.168.1.20:3000" + tail, link, true));  // a dev build's fake server
  TEST_ASSERT_FALSE(link.https);
  TEST_ASSERT_EQUAL(3000, link.port);
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com" + tail + "?x=1", link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com" + tail + "#x", link, false));
  TEST_ASSERT_FALSE(parseLink("https://user:pw@thesleepyfroggo.com" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com/api/overlay/" + std::string(kKey), link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com" + tail + "/status", link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com" + tail + "x", link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com:0" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com:70000" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("https://" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("https://bad host" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com/api/deck-device/1234-k3v9q2m7xa-Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5",
                              link, false));
  TEST_ASSERT_FALSE(parseLink("https://thesleepyfroggo.com/api/deck-device/123456789012345678-K3V9Q2M7XA-"
                              "Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5",
                              link, false));
  TEST_ASSERT_FALSE(parseLink("thesleepyfroggo.com" + tail, link, false));
  TEST_ASSERT_FALSE(parseLink("", link, false));
}

// ── Layout ──────────────────────────────────────────────────────────────────

void test_grid_four_columns() {
  const Grid grid = gridFor(4, 4);
  TEST_ASSERT_EQUAL(4, grid.columns);
  TEST_ASSERT_EQUAL(3, grid.rows);
  TEST_ASSERT_EQUAL(12, grid.perPage);
  TEST_ASSERT_EQUAL(1, grid.pages);
  TEST_ASSERT_EQUAL(74, grid.buttonW);
  TEST_ASSERT_EQUAL(67, grid.buttonH);
  // Every slot is on screen, below the status bar, and slots don't overlap.
  for (int s = 0; s < grid.perPage; s++) {
    const Rect r = slotRect(grid, s);
    TEST_ASSERT_TRUE(r.x >= 0 && r.y >= kBarH && r.x + r.w <= kScreenW && r.y + r.h <= kScreenH);
    for (int t = 0; t < s; t++) TEST_ASSERT_FALSE(r.intersects(slotRect(grid, t)));
    // The middle of a slot hits that slot.
    TEST_ASSERT_EQUAL(s, slotAt(grid, r.x + r.w / 2, r.y + r.h / 2));
  }
}

void test_grid_columns_and_pages() {
  // 5 and 6 deck columns still draw 4 across on 320 px; 3 stays 3 (bigger buttons).
  TEST_ASSERT_EQUAL(4, gridFor(6, 10).columns);
  TEST_ASSERT_EQUAL(4, gridFor(5, 10).columns);
  const Grid three = gridFor(3, 20);
  TEST_ASSERT_EQUAL(3, three.columns);
  TEST_ASSERT_EQUAL(9, three.perPage);
  TEST_ASSERT_EQUAL(3, three.pages);
  TEST_ASSERT_EQUAL(100, three.buttonW);
  TEST_ASSERT_EQUAL(1, gridFor(4, 0).pages);
  TEST_ASSERT_EQUAL(1, gridFor(4, 12).pages);
  TEST_ASSERT_EQUAL(2, gridFor(4, 13).pages);
  TEST_ASSERT_EQUAL(3, gridFor(4, 32).pages);
  TEST_ASSERT_EQUAL(1, pageOf(three, 9));
  TEST_ASSERT_EQUAL(0, pageOf(three, 8));
  TEST_ASSERT_EQUAL(18, indexAt(three, 2, 0, 20));
  TEST_ASSERT_EQUAL(19, indexAt(three, 2, 1, 20));
  TEST_ASSERT_EQUAL(-1, indexAt(three, 2, 2, 20));
  TEST_ASSERT_EQUAL(-1, indexAt(three, 0, 9, 20));
}

void test_slot_hits() {
  const Grid grid = gridFor(4, 12);
  TEST_ASSERT_EQUAL(-1, slotAt(grid, 100, 5));  // the status bar
  TEST_ASSERT_EQUAL(0, slotAt(grid, 0, kGridTop));
  TEST_ASSERT_EQUAL(11, slotAt(grid, 319, 239));
  // A tap in the gap between two buttons goes to one of them.
  const Rect a = slotRect(grid, 0);
  const int gapX = a.x + a.w + 1;
  const int hit = slotAt(grid, gapX, a.y + 10);
  TEST_ASSERT_TRUE(hit == 0 || hit == 1);
}

void test_status_bar_areas_dont_overlap() {
  TEST_ASSERT_FALSE(gearRect().intersects(pageNextRect()));
  TEST_ASSERT_FALSE(pageNextRect().intersects(pagePrevRect()));
  TEST_ASSERT_TRUE(gearRect().contains(kScreenW - 1, 0));
  // The touch areas take in the whole arrow, don't overlap, and leave no gap
  // between them or before the gear where a miss would press a button.
  const Rect prev = pagePrevTouch();
  const Rect next = pageNextTouch();
  const Rect cog = gearTouch(true);
  const auto covers = [](const Rect& outer, const Rect& inner) {
    return outer.contains(inner.x, inner.y) && outer.contains(inner.x + inner.w - 1, inner.y + inner.h - 1);
  };
  TEST_ASSERT_TRUE(covers(prev, pagePrevRect()));
  TEST_ASSERT_TRUE(covers(next, pageNextRect()));
  TEST_ASSERT_EQUAL(prev.x + prev.w, next.x);
  TEST_ASSERT_EQUAL(next.x + next.w, cog.x);
  TEST_ASSERT_TRUE(prev.w >= 50 && next.w >= 50);
  // They cover the top edge of the first row, but not the middle of any button.
  for (int columns = 3; columns <= 4; columns++) {
    const Grid grid = gridFor(columns, 30);
    for (int slot = 0; slot < grid.perPage; slot++) {
      const Rect r = slotRect(grid, slot);
      for (const Rect& nav : {prev, next, cog}) {
        TEST_ASSERT_TRUE(nav.y + nav.h > kGridTop + 8);
        TEST_ASSERT_FALSE(nav.contains(r.x + r.w / 2, r.y + r.h / 3));
      }
    }
  }
  // A press right in the corner reads as just outside the screen: it's still the gear.
  for (const bool arrows : {false, true}) {
    TEST_ASSERT_FALSE(gearTouch(arrows).contains(kScreenW + 6, -4));
    TEST_ASSERT_TRUE(gearTouch(arrows).contains(onScreen(kScreenW + 6, kScreenW), onScreen(-4, kScreenH)));
  }
  TEST_ASSERT_EQUAL(0, onScreen(0, kScreenW));
  TEST_ASSERT_EQUAL(150, onScreen(150, kScreenW));
  TEST_ASSERT_EQUAL(kScreenW - 1, onScreen(kScreenW, kScreenW));
  // Without arrows the gear is easier to hit.
  TEST_ASSERT_TRUE(gearRect(false).w > gearRect().w);
  const Rect gear = gearRect(false);
  TEST_ASSERT_TRUE(setupActionRect().y + setupActionRect().h <= kScreenH);
  TEST_ASSERT_FALSE(setupActionRect().intersects(gear));
  TEST_ASSERT_TRUE(toastRect().y + toastRect().h <= kScreenH);
}

void test_toast_places() {
  // Both places stay off the status bar (the gear and page arrows).
  for (bool top : {false, true}) {
    const Rect t = toastRect(top);
    TEST_ASSERT_TRUE(t.y >= kBarH + 6);
    TEST_ASSERT_TRUE(t.y + t.h <= kScreenH);
    TEST_ASSERT_FALSE(t.intersects(gearRect()));
    TEST_ASSERT_FALSE(t.intersects(pagePrevRect()));
  }
  // The bottom strip covers the bottom row only; the top one never covers it.
  for (int columns = 3; columns <= 6; columns++) {
    const Grid grid = gridFor(columns, 20);
    for (int slot = 0; slot < grid.perPage; slot++) {
      const bool bottomRow = slot / grid.columns == grid.rows - 1;
      TEST_ASSERT_EQUAL(bottomRow, toastCovers(grid, slot));
      if (bottomRow) TEST_ASSERT_FALSE(slotRect(grid, slot).intersects(toastRect(true)));
    }
  }
  TEST_ASSERT_FALSE(toastCovers(gridFor(4, 12), -1));
  TEST_ASSERT_FALSE(toastCovers(gridFor(4, 12), 12));
}

// ── Text wrapping and button layout ─────────────────────────────────────────

void test_wrap_text() {
  auto lines = wrapText("Just Chatting", 70, 2, measure7);  // 10 chars per line
  TEST_ASSERT_EQUAL(2, static_cast<int>(lines.size()));
  TEST_ASSERT_EQUAL_STRING("Just", lines[0].c_str());
  TEST_ASSERT_EQUAL_STRING("Chatting", lines[1].c_str());

  lines = wrapText("Mic", 70, 2, measure7);
  TEST_ASSERT_EQUAL(1, static_cast<int>(lines.size()));

  lines = wrapText("Start the big stream now please", 70, 2, measure7);
  TEST_ASSERT_EQUAL(2, static_cast<int>(lines.size()));
  TEST_ASSERT_EQUAL_STRING("Start the", lines[0].c_str());
  TEST_ASSERT_TRUE(measure7(lines[1]) <= 70);
  TEST_ASSERT_EQUAL_STRING("...", lines[1].substr(lines[1].size() - 3).c_str());

  lines = wrapText("Supercalifragilistic", 70, 2, measure7);  // one long word is broken
  TEST_ASSERT_EQUAL(2, static_cast<int>(lines.size()));
  TEST_ASSERT_EQUAL_STRING("Supercalif", lines[0].c_str());
  TEST_ASSERT_EQUAL_STRING("ragilistic", lines[1].c_str());

  lines = wrapText("Just Chatting", 70, 1, measure7);
  TEST_ASSERT_EQUAL(1, static_cast<int>(lines.size()));
  TEST_ASSERT_EQUAL_STRING("Just...", lines[0].c_str());

  for (const auto& line : wrapText("A very long label with words", 49, 2, measure7))
    TEST_ASSERT_TRUE(measure7(line) <= 49);
}

void test_fit_text() {
  TEST_ASSERT_EQUAL_STRING("Desk deck", fitText("Desk deck", 70, measure7).c_str());
  TEST_ASSERT_EQUAL_STRING("Desk...", fitText("Desk deck here", 49, measure7).c_str());
}

void test_button_layout_fits() {
  ButtonMetrics metrics;
  metrics.lineH = 14;
  metrics.badgeH = 12;
  metrics.badgeTextW = 36;
  const Grid grid = gridFor(4, 12);
  // Icon and two lines fit a 4-column button.
  ButtonLayout l = layoutButton(grid.buttonW, grid.buttonH, 24, "Just Chatting", "", metrics, measure7);
  TEST_ASSERT_EQUAL(24, l.iconSize);
  TEST_ASSERT_EQUAL(2, static_cast<int>(l.lines.size()));
  TEST_ASSERT_TRUE(l.iconY >= metrics.inset);
  const int bottom = l.firstLineY + metrics.lineH / 2 + metrics.lineH;
  TEST_ASSERT_TRUE(bottom <= grid.buttonH - metrics.edgeBand - metrics.inset);
  // With a badge too, something gives: the icon goes before the label is cut.
  l = layoutButton(grid.buttonW, grid.buttonH, 24, "Just Chatting", "On air", metrics, measure7);
  TEST_ASSERT_TRUE(l.badge);
  TEST_ASSERT_EQUAL(0, l.iconSize);
  TEST_ASSERT_EQUAL(2, static_cast<int>(l.lines.size()));
  // A short label keeps its icon next to a badge.
  l = layoutButton(grid.buttonW, grid.buttonH, 24, "Mic", "Muted", metrics, measure7);
  TEST_ASSERT_EQUAL(24, l.iconSize);
  TEST_ASSERT_EQUAL(1, static_cast<int>(l.lines.size()));
  TEST_ASSERT_TRUE(l.badgeRect.x >= 0 && l.badgeRect.x + l.badgeRect.w <= grid.buttonW);
  TEST_ASSERT_TRUE(l.badgeRect.y + l.badgeRect.h <= l.iconY);
  // No icon: the label alone, centred.
  l = layoutButton(grid.buttonW, grid.buttonH, 0, "Ribbit", "", metrics, measure7);
  TEST_ASSERT_EQUAL(0, l.iconSize);
  TEST_ASSERT_EQUAL(1, static_cast<int>(l.lines.size()));
  TEST_ASSERT_TRUE(l.firstLineY > grid.buttonH / 3);
}

void test_icon_sizes() {
  TEST_ASSERT_EQUAL(30, iconSizeFor(3));
  TEST_ASSERT_EQUAL(24, iconSizeFor(4));
}

// ── Timing and state machines ───────────────────────────────────────────────

void test_backoff() {
  Backoff backoff;
  TEST_ASSERT_EQUAL_UINT32(2000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(4000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(8000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(16000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(32000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(60000, backoff.fail());
  TEST_ASSERT_EQUAL_UINT32(60000, backoff.fail());
  TEST_ASSERT_EQUAL(7, backoff.failures());
  backoff.reset();
  TEST_ASSERT_EQUAL(0, backoff.failures());
  TEST_ASSERT_EQUAL_UINT32(2000, backoff.fail());
}

void test_reached_wraps() {
  TEST_ASSERT_TRUE(reached(100, 100));
  TEST_ASSERT_FALSE(reached(99, 100));
  TEST_ASSERT_TRUE(reached(5, 0xfffffff0u));  // millis() wrapped
  TEST_ASSERT_FALSE(reached(0xfffffff0u, 5));
}

void test_hold_never_goes_stale() {
  Hold hold;
  TEST_ASSERT_FALSE(hold.holding(0));
  hold.start(1000, 2000);
  TEST_ASSERT_TRUE(hold.holding(1000));
  TEST_ASSERT_TRUE(hold.holding(2999));
  TEST_ASSERT_FALSE(hold.holding(3000));
  // Over 2^31 ms (24.8 days) later a bare deadline reads as "future" again;
  // the hold stays over.
  TEST_ASSERT_FALSE(reached(3000u + 0x80000000u, 3000));
  TEST_ASSERT_FALSE(hold.holding(3000u + 0x80000000u));
  TEST_ASSERT_FALSE(hold.holding(3000u + 0xF0000000u));
  // Even unpolled for that long, a hold started long ago is over.
  hold.start(1000, 2000);
  TEST_ASSERT_FALSE(hold.holding(1000u + 0x80000005u));
  // Across the millis() wrap, and clear().
  hold.start(0xfffff000u, 10000);
  TEST_ASSERT_TRUE(hold.holding(100));
  TEST_ASSERT_FALSE(hold.holding(0xfffff000u + 10000u));
  hold.start(5, 60000);
  hold.clear();
  TEST_ASSERT_FALSE(hold.holding(6));
  hold.start(5, 0);
  TEST_ASSERT_FALSE(hold.holding(5));
}

void test_pending_presses() {
  PendingPresses pending;
  pending.add("press-aaaa-1", 1000);
  pending.add("press-bbbb-2", 5000);
  TEST_ASSERT_EQUAL(2, static_cast<int>(pending.size()));
  pending.expire(8999);
  TEST_ASSERT_EQUAL(2, static_cast<int>(pending.size()));
  pending.expire(9000);  // 8 s after the first
  TEST_ASSERT_EQUAL(1, static_cast<int>(pending.size()));
  TEST_ASSERT_TRUE(pending.take("press-bbbb-2"));
  TEST_ASSERT_FALSE(pending.take("press-bbbb-2"));
  TEST_ASSERT_TRUE(pending.empty());
  for (int i = 0; i < 10; i++) pending.add("press-id-" + std::to_string(i), 100);
  TEST_ASSERT_EQUAL(8, static_cast<int>(pending.size()));
  TEST_ASSERT_EQUAL_STRING("press-id-2", pending.ids()[0].c_str());
}

void test_armer() {
  Armer armer;
  // A plain button presses straight away.
  TEST_ASSERT_TRUE(armer.tap(0, false, 0) == TapAction::Press);
  // End Stream: the first tap arms, the second within 3 s sends with confirm.
  TEST_ASSERT_TRUE(armer.tap(3, true, 1000) == TapAction::Arm);
  TEST_ASSERT_EQUAL(3, armer.armed(2000));
  TEST_ASSERT_TRUE(armer.tap(3, true, 3999) == TapAction::PressConfirm);
  TEST_ASSERT_EQUAL(-1, armer.armed(4000));
  // Too slow: it disarms quietly and the next tap arms again.
  TEST_ASSERT_TRUE(armer.tap(3, true, 10000) == TapAction::Arm);
  TEST_ASSERT_EQUAL(-1, armer.armed(13000));
  TEST_ASSERT_TRUE(armer.tap(3, true, 13001) == TapAction::Arm);
  // Tapping another button disarms it.
  TEST_ASSERT_TRUE(armer.tap(1, false, 13500) == TapAction::Press);
  TEST_ASSERT_EQUAL(-1, armer.armed(13600));
  TEST_ASSERT_TRUE(armer.tap(3, true, 14000) == TapAction::Arm);
  // A needsConfirm answer arms the button too.
  armer.disarm();
  armer.arm(2, 20000);
  TEST_ASSERT_TRUE(armer.tap(2, true, 21000) == TapAction::PressConfirm);
  // A new deck moved the armed button: it stays armed, same time left.
  armer.arm(4, 30000);
  armer.moveTo(7);
  TEST_ASSERT_EQUAL(7, armer.armed(32000));
  TEST_ASSERT_EQUAL(-1, armer.armed(33000));
  armer.moveTo(5);  // nothing armed: stays that way
  TEST_ASSERT_EQUAL(-1, armer.armed(33001));
  armer.arm(4, 40000);
  armer.moveTo(-1);
  TEST_ASSERT_EQUAL(-1, armer.armed(40001));
}

void test_retry_after() {
  TEST_ASSERT_EQUAL_UINT32(10000, retryAfterMs(nullptr));
  TEST_ASSERT_EQUAL_UINT32(10000, retryAfterMs(""));
  TEST_ASSERT_EQUAL_UINT32(10000, retryAfterMs("soon"));
  TEST_ASSERT_EQUAL_UINT32(5000, retryAfterMs("5"));
  TEST_ASSERT_EQUAL_UINT32(600000, retryAfterMs("99999"));
}

uint32_t fixedRandom() {
  static uint32_t n = 0;
  return n++ * 7;
}

void test_setup_wifi() {
  const uint8_t mac[6] = {0x24, 0x6f, 0x28, 0x01, 0xab, 0x0c};
  TEST_ASSERT_EQUAL_STRING("FrogDeck-AB0C", apName(mac).c_str());
  const std::string password = apPassword(fixedRandom);
  TEST_ASSERT_EQUAL(8, static_cast<int>(password.size()));
  for (char c : password) TEST_ASSERT_TRUE(std::strchr("0o1li", c) == nullptr);
  TEST_ASSERT_EQUAL_STRING("WIFI:T:WPA;S:FrogDeck-AB0C;P:abcd2345;;", wifiQr("FrogDeck-AB0C", "abcd2345").c_str());
  TEST_ASSERT_EQUAL_STRING("WIFI:T:WPA;S:a\\;b;P:p\\:w\\\\;;", wifiQr("a;b", "p:w\\").c_str());
}

void test_swipes() {
  TEST_ASSERT_EQUAL(1, swipeDirection(250, 120, 100, 130));   // right to left: next page
  TEST_ASSERT_EQUAL(-1, swipeDirection(60, 120, 200, 110));   // left to right: previous
  TEST_ASSERT_EQUAL(0, swipeDirection(100, 100, 130, 100));   // too short
  TEST_ASSERT_EQUAL(0, swipeDirection(100, 40, 200, 200));    // mostly vertical
}

void test_presses() {
  TEST_ASSERT_TRUE(isPress(false, 5, 70));    // an ordinary tap
  TEST_ASSERT_FALSE(isPress(true, 5, 70));    // it slid
  TEST_ASSERT_FALSE(isPress(false, 1, 0));    // a single reading: noise
  TEST_ASSERT_FALSE(isPress(false, 2, 15));
  TEST_ASSERT_FALSE(leftTap(100, 100, 110, 92));  // a finger rolls a little
  TEST_ASSERT_TRUE(leftTap(100, 100, 118, 100));
  // Too short to turn the page, but never a press either.
  TEST_ASSERT_TRUE(leftTap(100, 100, 130, 100));
  TEST_ASSERT_EQUAL(0, swipeDirection(100, 100, 130, 100));
  TEST_ASSERT_EQUAL(1, swipeDirection(150, 100, 100, 105));  // a short flick is enough
}

void test_wifi_join() {
  WifiJoin join;
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::None);
  TEST_ASSERT_FALSE(join.failed(8));  // our own disconnect before a try
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::None);
  // One refusal after a restart isn't a wrong password; several in a row are.
  TEST_ASSERT_TRUE(join.failed(2));
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::Other);
  TEST_ASSERT_EQUAL_UINT32(1500, join.retryMs());
  join.failed(15);
  join.failed(15);
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::Other);
  join.failed(204);
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::Password);
  TEST_ASSERT_EQUAL_UINT32(1500, join.retryMs());
  join.failed(15);
  TEST_ASSERT_EQUAL_UINT32(2000, join.retryMs());
  join.failed(15);
  TEST_ASSERT_EQUAL_UINT32(4000, join.retryMs());
  for (int i = 0; i < 300; i++) join.failed(15);
  TEST_ASSERT_EQUAL_UINT32(60000, join.retryMs());
  join.joined();
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::None);
  join.failed(201);
  join.failed(201);
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::NotFound);
  join.failed(2);
  TEST_ASSERT_TRUE(join.problem() == WifiProblem::Other);
}

// ── Wireless updates ────────────────────────────────────────────────────────

static const char* kSha = "0775b3566ad44b68aff6ebe6d29ffc1a6dd8f292de48e5fb2f7f6eb22a7e4848";

static std::string updateJson(const std::string& version, const std::string& path, const std::string& size,
                              const std::string& sha) {
  return "{\"version\":\"" + version + "\",\"path\":\"" + path + "\",\"size\":" + size + ",\"sha256\":\"" + sha +
         "\"}";
}

static bool parsesUpdate(const std::string& json) {
  UpdateInfo info;
  const bool ok = parseUpdate(json.data(), json.size(), info);
  TEST_ASSERT_EQUAL(ok, info.valid);
  return ok;
}

void test_versions() {
  TEST_ASSERT_TRUE(isVersion(FW_VERSION));
  TEST_ASSERT_TRUE(isVersion("1.2.3-beta.1"));
  for (const char* bad : {"", "1", "1.2", "1.2.", "v1.2.3", "1.2.3.4", "1.2.3-", "1.2.1234", "1.2.3 "})
    TEST_ASSERT_FALSE_MESSAGE(isVersion(bad), bad);
  TEST_ASSERT_EQUAL(0, compareVersions("1.1.0", "1.1.0"));
  TEST_ASSERT_TRUE(compareVersions("1.1.1", "1.1.0") > 0);
  TEST_ASSERT_TRUE(compareVersions("1.10.0", "1.9.9") > 0);  // numbers, not text
  TEST_ASSERT_TRUE(compareVersions("1.0.2", "1.1.0") < 0);
  TEST_ASSERT_TRUE(compareVersions("2.0.0-beta.1", "2.0.0") < 0);
  TEST_ASSERT_TRUE(compareVersions("2.0.0-beta.1", "1.9.9") > 0);
  TEST_ASSERT_EQUAL(0, compareVersions("1.1.0+abc", "1.1.0"));
}

void test_update_parses() {
  const std::string json = updateJson("1.2.0", "frog-deck-1.2.0.app.bin", "1484224", kSha);
  UpdateInfo info;
  TEST_ASSERT_TRUE(parseUpdate(json.data(), json.size(), info));
  TEST_ASSERT_EQUAL_STRING("1.2.0", info.version.c_str());
  TEST_ASSERT_EQUAL_STRING("frog-deck-1.2.0.app.bin", info.path.c_str());
  TEST_ASSERT_EQUAL_UINT32(1484224, info.size);
  TEST_ASSERT_EQUAL_STRING(kSha, info.sha256.c_str());
}

void test_update_rejects() {
  const std::string path = "frog-deck-1.2.0.app.bin";
  TEST_ASSERT_FALSE(parsesUpdate(""));
  TEST_ASSERT_FALSE(parsesUpdate("<!doctype html>"));
  TEST_ASSERT_FALSE(parsesUpdate("[]"));
  TEST_ASSERT_FALSE(parsesUpdate("{}"));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("latest", path, "1484224", kSha)));
  // Only a file name in the firmware folder: no other folder, site or file type.
  for (const char* bad : {"../x.bin", "a/b.bin", "//evil.example/x.bin", "https://evil.example/x.bin", "a..b.bin",
                          ".bin", "x.bin?y", "frog-deck.exe"})
    TEST_ASSERT_FALSE_MESSAGE(parsesUpdate(updateJson("1.2.0", bad, "1484224", kSha)), bad);
  // It has to fit an app slot, and be a number.
  TEST_ASSERT_TRUE(parsesUpdate(updateJson("1.2.0", path, "1966080", kSha)));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "1966081", kSha)));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "0", kSha)));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "-5", kSha)));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "\"1484224\"", kSha)));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "1484224", "abc")));
  TEST_ASSERT_FALSE(parsesUpdate(updateJson("1.2.0", path, "1484224", std::string(64, 'g'))));
}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_version_is_semver);
  RUN_TEST(test_hex_colors);
  RUN_TEST(test_blend);
  RUN_TEST(test_hello_parses);
  RUN_TEST(test_hello_clamps_poll_and_null_channel);
  RUN_TEST(test_hello_rejects_bad);
  RUN_TEST(test_deck_parses_the_doc_example);
  RUN_TEST(test_deck_off_and_mods);
  RUN_TEST(test_deck_sanitises);
  RUN_TEST(test_deck_rejects_bad);
  RUN_TEST(test_deck_caps_buttons);
  RUN_TEST(test_status_parses_the_doc_example);
  RUN_TEST(test_status_off_and_nulls);
  RUN_TEST(test_lit_rings);
  RUN_TEST(test_press_responses);
  RUN_TEST(test_error_message);
  RUN_TEST(test_request_bodies);
  RUN_TEST(test_ascii_text);
  RUN_TEST(test_link_parses);
  RUN_TEST(test_token_may_contain_dashes);
  RUN_TEST(test_link_rejects);
  RUN_TEST(test_grid_four_columns);
  RUN_TEST(test_grid_columns_and_pages);
  RUN_TEST(test_slot_hits);
  RUN_TEST(test_status_bar_areas_dont_overlap);
  RUN_TEST(test_toast_places);
  RUN_TEST(test_wrap_text);
  RUN_TEST(test_fit_text);
  RUN_TEST(test_button_layout_fits);
  RUN_TEST(test_icon_sizes);
  RUN_TEST(test_backoff);
  RUN_TEST(test_reached_wraps);
  RUN_TEST(test_hold_never_goes_stale);
  RUN_TEST(test_pending_presses);
  RUN_TEST(test_armer);
  RUN_TEST(test_retry_after);
  RUN_TEST(test_setup_wifi);
  RUN_TEST(test_swipes);
  RUN_TEST(test_presses);
  RUN_TEST(test_wifi_join);
  RUN_TEST(test_versions);
  RUN_TEST(test_update_parses);
  RUN_TEST(test_update_rejects);
  return UNITY_END();
}
