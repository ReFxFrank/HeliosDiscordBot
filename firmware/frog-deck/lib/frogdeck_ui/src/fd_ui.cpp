#include "fd_ui.h"

#include <algorithm>

#include "fd_color.h"
#include "fd_version.h"

namespace fd {
namespace ui {

namespace {

namespace pal = palette;

const lgfx::IFont* labelFont() { return &lgfx::fonts::DejaVu12; }
const lgfx::IFont* smallFont() { return &lgfx::fonts::DejaVu9; }
const lgfx::IFont* titleFont() { return &lgfx::fonts::FreeSansBold9pt7b; }
const lgfx::IFont* bigFont() { return &lgfx::fonts::FreeSansBold12pt7b; }

constexpr int kEdgeBand = 4;
constexpr int kRing = 3;
constexpr uint32_t kBarLine = 0xe6d5b8;

MeasureText measureWith(Gfx& g, const lgfx::IFont* font) {
  return [&g, font](const std::string& text) {
    g.setFont(font);
    return static_cast<int>(g.textWidth(text.c_str()));
  };
}

void text(Gfx& g, const lgfx::IFont* font, uint32_t color, lgfx::textdatum_t datum, int x, int y,
          const std::string& value) {
  g.setFont(font);
  g.setTextColor(color);
  g.setTextDatum(datum);
  g.drawString(value.c_str(), x, y);
}

void pill(Gfx& g, int x, int y, int w, int h, uint32_t fill, uint32_t border, uint32_t ink, const std::string& word,
          const lgfx::IFont* font) {
  g.fillRoundRect(x, y, w, h, h / 2, fill);
  if (border != fill) g.drawRoundRect(x, y, w, h, h / 2, border);
  text(g, font, ink, lgfx::textdatum::middle_center, x + w / 2, y + h / 2 + 1, word);
}

uint32_t dotColor(Tone tone) {
  switch (tone) {
    case Tone::Good: return pal::dotGood;
    case Tone::Warn: return pal::dotWarn;
    case Tone::Bad: return pal::dotBad;
    case Tone::Unknown: break;
  }
  return pal::dotUnknown;
}

// A small button for the settings and setup screens.
void plainButton(Gfx& g, const Rect& r, const std::string& label, uint32_t face, uint32_t ink) {
  g.fillRoundRect(r.x, r.y + 2, r.w, r.h - 2, 8, pal::outline);
  g.fillRoundRect(r.x, r.y, r.w, r.h - 2, 8, pal::outline);
  g.fillRoundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 5, 7, face);
  text(g, labelFont(), ink, lgfx::textdatum::middle_center, r.x + r.w / 2, r.y + (r.h - 3) / 2 + 1, label);
}

}  // namespace

uint32_t hash(uint32_t seed, const std::string& value) {
  uint32_t h = seed ^ 2166136261u;
  for (char c : value) {
    h ^= static_cast<uint8_t>(c);
    h *= 16777619u;
  }
  h ^= 0xff;
  h *= 16777619u;
  return h;
}

uint32_t hash(uint32_t seed, uint32_t value) {
  uint32_t h = seed ^ 2166136261u;
  for (int i = 0; i < 4; i++) {
    h ^= (value >> (i * 8)) & 0xff;
    h *= 16777619u;
  }
  return h;
}

uint32_t toneColor(Tone tone) { return dotColor(tone); }

// ── Status bar ──────────────────────────────────────────────────────────────

uint32_t BarModel::key() const {
  uint32_t h = hash(1, static_cast<uint32_t>(wifi) | static_cast<uint32_t>(server) << 4 |
                           static_cast<uint32_t>(app) << 8 | static_cast<uint32_t>(vts) << 12 |
                           static_cast<uint32_t>(live) << 16 | static_cast<uint32_t>(mods) << 17);
  h = hash(h, name);
  h = hash(h, static_cast<uint32_t>(page) << 8 | static_cast<uint32_t>(pages));
  return h;
}

void drawBar(Gfx& g, int ox, int oy, const BarModel& bar) {
  g.fillRect(ox, oy, kScreenW, kBarH, pal::surface);
  g.drawFastHLine(ox, oy + kBarH - 1, kScreenW, kBarLine);
  const int cy = oy + kBarH / 2 - 1;
  // Wi-Fi, server, OBS / Streamlabs, VTube Studio.
  const Tone dots[] = {bar.wifi, bar.server, bar.app, bar.vts};
  int x = ox + 9;
  for (Tone tone : dots) {
    g.fillCircle(x, cy, 4, dotColor(tone));
    g.drawCircle(x, cy, 4, blend(dotColor(tone), pal::outline, 90));
    x += 11;
  }
  x += 2;
  if (bar.live) {
    pill(g, x, cy - 7, 34, 15, pal::ringRed, pal::ringRed, pal::white, "LIVE", smallFont());
    x += 40;
  }
  // Right side, right to left: gear, page arrows, the mods' badge.
  int right = ox + gearRect().x - 2;
  const Rect gear = gearRect();
  const IconMask* cog = uiIcon("settings", 18);
  const int gx = ox + gear.x + (gear.w - 18) / 2;
  const int gy = oy + (kBarH - 18) / 2 - 1;
  drawMask(g, cog, gx, gy, pal::outline, pal::surface);
  if (bar.pages > 1) {
    const Rect prev = pagePrevRect();
    const Rect next = pageNextRect();
    const uint32_t prevInk = bar.page > 0 ? pal::outline : pal::dotUnknown;
    const uint32_t nextInk = bar.page < bar.pages - 1 ? pal::outline : pal::dotUnknown;
    const uint32_t prevFill = bar.page > 0 ? pal::frogLight : pal::surface;
    const uint32_t nextFill = bar.page < bar.pages - 1 ? pal::frogLight : pal::surface;
    g.fillRoundRect(ox + prev.x, oy + 1, prev.w, kBarH - 3, 6, prevFill);
    g.fillRoundRect(ox + next.x, oy + 1, next.w, kBarH - 3, 6, nextFill);
    drawMask(g, uiIcon("chevron-left", 18), ox + prev.x + (prev.w - 18) / 2, gy, prevInk, prevFill);
    drawMask(g, uiIcon("chevron-right", 18), ox + next.x + (next.w - 18) / 2, gy, nextInk, nextFill);
    const std::string pages = std::to_string(bar.page + 1) + "/" + std::to_string(bar.pages);
    text(g, labelFont(), pal::text, lgfx::textdatum::middle_center, ox + (prev.x + prev.w + next.x) / 2, cy + 1,
         pages);
    right = ox + prev.x - 2;
  }
  if (bar.mods) {
    g.setFont(smallFont());
    const int w = static_cast<int>(g.textWidth("Mods' deck")) + 12;
    pill(g, right - w, cy - 7, w, 15, pal::frogLight, pal::frogDark, pal::text, "Mods' deck", smallFont());
    right -= w + 5;
  }
  const int nameW = right - x - 2;
  if (nameW > 12 && !bar.name.empty()) {
    const std::string name = fitText(bar.name, nameW, measureWith(g, labelFont()));
    text(g, labelFont(), pal::text, lgfx::textdatum::middle_left, x, cy + 1, name);
  }
}

// ── Buttons ─────────────────────────────────────────────────────────────────

uint32_t buttonKey(const Button& button, const LitState& lit, Look look, int iconSize, int w, int h) {
  uint32_t k = hash(7, button.id);
  k = hash(k, button.label);
  k = hash(k, button.icon);
  k = hash(k, button.color);
  k = hash(k, button.edge);
  k = hash(k, button.ink);
  k = hash(k, static_cast<uint32_t>(button.confirm) | static_cast<uint32_t>(lit.code) << 1 |
                  static_cast<uint32_t>(look) << 8 | static_cast<uint32_t>(iconSize) << 16);
  k = hash(k, lit.word);
  return hash(k, static_cast<uint32_t>(w) << 16 | static_cast<uint32_t>(h));
}

void drawButton(Gfx& g, int ox, int oy, int w, int h, int iconSize, const Button& button, const LitState& lit,
                Look look) {
  uint32_t face = button.color;
  uint32_t edge = button.edge;
  uint32_t ink = button.ink;
  std::string label = button.label;
  const bool armed = look == Look::Armed || look == Look::ArmedBright;
  if (armed) {
    face = pal::armedFace;
    edge = pal::armedEdge;
    ink = pal::outline;
    label = "Tap again";
  }
  const bool greyed = look == Look::Greyed;
  if (greyed) {
    face = greyed ? fd::greyed(face) : face;
    edge = fd::greyed(edge);
    ink = blend(fd::greyed(ink), luminance(face) > 128 ? 0x000000 : 0xffffff, 60);
  }
  if (look == Look::Pressed) face = blend(face, edge, 120);
  // The slot: background, then the ring when pressed, lit (green, or red for muted / live) or armed.
  g.fillRect(ox, oy, w, h, pal::background);
  uint32_t ring = 0;
  bool hasRing = false;
  if (armed) {
    ring = look == Look::ArmedBright ? pal::ringRed : pal::armedRingSoft;
    hasRing = true;
  } else if (look == Look::Pressed) {
    ring = pal::outline;
    hasRing = true;
  } else if (!greyed && litOn(lit.code)) {
    ring = litAlert(lit.code) ? pal::ringRed : pal::ringGreen;
    hasRing = true;
  }
  if (hasRing) g.fillRoundRect(ox, oy, w, h, 12, ring);
  // The body: outline, the darker edge band at the bottom, the face.
  const int bx = ox + kRing;
  const int by = oy + kRing;
  const int bw = w - 2 * kRing;
  const int bh = h - 2 * kRing;
  const int press = look == Look::Pressed ? 2 : 0;
  g.fillRoundRect(bx, by, bw, bh, 9, pal::outline);
  g.fillRoundRect(bx + 1, by + 1, bw - 2, bh - 2, 8, edge);
  g.fillRoundRect(bx + 1, by + 1 + press, bw - 2, bh - 2 - kEdgeBand, 8, face);

  // Content.
  const IconMask* icon = armed ? nullptr : deckIcon(button.icon.c_str(), iconSize);
  const std::string badge = armed ? "" : lit.word;
  ButtonMetrics metrics;
  g.setFont(labelFont());
  metrics.lineH = static_cast<int>(g.fontHeight()) - 1;
  g.setFont(smallFont());
  metrics.badgeH = static_cast<int>(g.fontHeight()) + 3;
  metrics.badgeTextW = badge.empty() ? 0 : static_cast<int>(g.textWidth(badge.c_str()));
  metrics.edgeBand = kEdgeBand;
  metrics.inset = kRing + 1;
  const ButtonLayout layout =
      layoutButton(w, h, icon ? iconSize : 0, label, badge, metrics, measureWith(g, labelFont()));
  if (layout.badge) {
    const Rect& r = layout.badgeRect;
    uint32_t fill = pal::surface;
    uint32_t border = pal::outline;
    uint32_t word = pal::text;
    if (litOn(lit.code)) {
      fill = litAlert(lit.code) ? pal::ringRed : pal::ringGreen;
      border = fill;
      word = pal::white;
    }
    if (greyed) {
      fill = fd::greyed(fill);
      border = fd::greyed(border);
    }
    pill(g, ox + r.x, oy + r.y + press, r.w, r.h, fill, border, word, badge, smallFont());
  }
  if (layout.iconSize > 0) drawMask(g, icon, ox + layout.iconX, oy + layout.iconY + press, ink, face);
  for (size_t i = 0; i < layout.lines.size(); i++) {
    text(g, labelFont(), ink, lgfx::textdatum::middle_center, ox + w / 2,
         oy + layout.firstLineY + static_cast<int>(i) * layout.lineH + press, layout.lines[i]);
  }
}

// ── Toast ───────────────────────────────────────────────────────────────────

void drawToast(Gfx& g, int ox, int oy, int w, int h, const std::string& message, Tone tone) {
  uint32_t fill = pal::dotGood;
  uint32_t ink = pal::white;
  if (tone == Tone::Warn) {
    fill = pal::dotWarn;
    ink = pal::text;
  } else if (tone == Tone::Bad) {
    fill = pal::ringRed;
  } else if (tone == Tone::Unknown) {
    fill = pal::surface;
    ink = pal::text;
  }
  g.fillRoundRect(ox, oy, w, h, 10, pal::outline);
  g.fillRoundRect(ox + 1, oy + 1, w - 2, h - 2, 9, fill);
  g.setFont(labelFont());
  const int lineH = static_cast<int>(g.fontHeight()) - 1;
  const auto lines = wrapText(message, w - 20, (h - 6) / lineH, measureWith(g, labelFont()));
  const int top = oy + h / 2 - (static_cast<int>(lines.size()) * lineH) / 2 + lineH / 2;
  for (size_t i = 0; i < lines.size(); i++)
    text(g, labelFont(), ink, lgfx::textdatum::middle_center, ox + w / 2, top + static_cast<int>(i) * lineH,
         lines[i]);
}

// ── Screens ─────────────────────────────────────────────────────────────────

void clearBody(Gfx& g) { g.fillRect(0, kBarH, kScreenW, kScreenH - kBarH, pal::background); }

void drawMessage(Gfx& g, const char* icon, const std::string& title, const std::string& body,
                 const std::string& action) {
  clearBody(g);
  int y = kBarH + (action.empty() ? 24 : 14);
  const IconMask* mask = icon ? uiIcon(icon, 40) : nullptr;
  if (mask) {
    drawMask(g, mask, (kScreenW - 40) / 2, y, pal::muted, pal::background);
    y += 52;
  } else {
    y += 26;
  }
  g.setFont(titleFont());
  for (const auto& line : wrapText(title, kScreenW - 40, 2, measureWith(g, titleFont()))) {
    text(g, titleFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, y, line);
    y += 20;
  }
  y += 4;
  g.setFont(labelFont());
  const int lineH = static_cast<int>(g.fontHeight());
  for (const auto& line : wrapText(body, kScreenW - 40, 5, measureWith(g, labelFont()))) {
    text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, y, line);
    y += lineH;
  }
  if (!action.empty()) plainButton(g, setupActionRect(), action, pal::frogLight, pal::text);
}

void drawFrog(Gfx& g, int cx, int cy, int size) {
  const float s = size / 100.0f;
  auto px = [s](float v) { return static_cast<int>(v * s + 0.5f); };
  // Outline, then the body: a wide head with two eye bumps.
  g.fillEllipse(cx, cy + px(12), px(50), px(34), pal::frogDark);
  g.fillCircle(cx - px(26), cy - px(14), px(19), pal::frogDark);
  g.fillCircle(cx + px(26), cy - px(14), px(19), pal::frogDark);
  g.fillEllipse(cx, cy + px(12), px(47), px(31), pal::frog);
  g.fillCircle(cx - px(26), cy - px(14), px(16), pal::frog);
  g.fillCircle(cx + px(26), cy - px(14), px(16), pal::frog);
  // Eyes.
  g.fillCircle(cx - px(26), cy - px(14), px(10), pal::white);
  g.fillCircle(cx + px(26), cy - px(14), px(10), pal::white);
  g.fillCircle(cx - px(24), cy - px(12), px(5), pal::text);
  g.fillCircle(cx + px(28), cy - px(12), px(5), pal::text);
  // Cheeks and a smile.
  g.fillEllipse(cx - px(32), cy + px(14), px(7), px(4), pal::blush);
  g.fillEllipse(cx + px(32), cy + px(14), px(7), px(4), pal::blush);
  g.fillArc(cx, cy + px(6), px(18), px(15), 25.0f, 155.0f, pal::frogDark);
}

void drawSplash(Gfx& g, const std::string& line, const std::string& small, const std::string& small2) {
  g.fillScreen(pal::background);
  drawFrog(g, kScreenW / 2, 92, 110);
  text(g, bigFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, 158, "Frog Deck");
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 186, line);
  if (small2.empty()) {
    text(g, smallFont(), pal::dotUnknown, lgfx::textdatum::middle_center, kScreenW / 2, 222, small);
  } else {
    text(g, smallFont(), pal::dotUnknown, lgfx::textdatum::middle_center, kScreenW / 2, 212, small);
    text(g, smallFont(), pal::dotUnknown, lgfx::textdatum::middle_center, kScreenW / 2, 226, small2);
  }
}

void drawCalibrationIntro(Gfx& g) {
  g.fillScreen(pal::background);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, 92, "Touch setup");
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 120,
       "Tap each corner arrow as it appears,");
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 136,
       "as exactly as you can. A fingernail");
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 152, "or a stylus works best.");
}

Rect setupCancelRect() { return Rect{10, 198, 84, 34}; }

void drawSetup(Gfx& g, const SetupModel& model) {
  g.fillScreen(pal::background);
  g.fillRect(0, 0, kScreenW, 30, pal::frogLight);
  g.drawFastHLine(0, 30, kScreenW, pal::frogDark);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_left, 10, 16, "Set up your Frog Deck");
  // Left column (to x = 196): the steps. Right: the QR code and the frog.
  const int left = 10;
  int y = 44;
  const auto line = [&](const lgfx::IFont* font, uint32_t color, const std::string& value, int step) {
    text(g, font, color, lgfx::textdatum::middle_left, left, y, value);
    y += step;
  };
  line(labelFont(), pal::text, "1. On your phone, join", 19);
  line(titleFont(), pal::frogDark, model.apName, 21);
  line(labelFont(), pal::muted, "password", 18);
  line(titleFont(), pal::text, model.apPassword, 21);
  line(labelFont(), pal::muted, "or scan the code.", 24);
  line(labelFont(), pal::text, "2. Follow the page", 15);
  line(labelFont(), pal::text, "that opens (or go to", 15);
  line(labelFont(), pal::text, "192.168.4.1).", 15);
  // The QR code to join the setup Wi-Fi, on a white card.
  const int qrSize = 104;
  const int qrX = kScreenW - qrSize - 12;
  const int qrY = 42;
  g.fillRoundRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 8, pal::outline);
  g.fillRoundRect(qrX - 5, qrY - 5, qrSize + 10, qrSize + 10, 7, pal::white);
  g.qrcode(model.qr.c_str(), qrX, qrY, qrSize, 3);
  drawFrog(g, qrX + qrSize / 2, 196, 56);
  if (!model.note.empty()) {
    g.setFont(smallFont());
    const int noteX = model.canCancel ? setupCancelRect().x + setupCancelRect().w + 8 : left;
    const auto lines = wrapText(model.note, 196 - noteX, 2, measureWith(g, smallFont()));
    int noteY = lines.size() > 1 ? 209 : 215;
    for (const auto& note : lines) {
      text(g, smallFont(), pal::muted, lgfx::textdatum::middle_left, noteX, noteY, note);
      noteY += 12;
    }
  }
  if (model.canCancel) plainButton(g, setupCancelRect(), "Cancel", pal::surface, pal::text);
}

namespace {
constexpr Rect kProgress{40, 166, kScreenW - 80, 18};
}

// Nothing is wiped here: writing the update to flash slows the drawing, so a
// bar that's cleared and redrawn flickers. The green only grows over the
// empty bar, and the number's background comes with its letters.
void drawUpdateProgress(Gfx& g, int percent) {
  const Rect& r = kProgress;
  const int shown = std::max(0, std::min(100, percent));
  const int filled = (r.w - 4) * shown / 100;
  if (filled > 0) {
    g.setClipRect(r.x + 2, r.y + 2, filled, r.h - 4);
    g.fillRoundRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4, 7, pal::frog);
    g.clearClipRect();
  }
  g.setFont(labelFont());
  g.setTextColor(pal::text, pal::background);
  g.setTextDatum(lgfx::textdatum::middle_center);
  g.setTextPadding(60);
  g.drawString((std::to_string(shown) + "%").c_str(), kScreenW / 2, 199);
  g.setTextPadding(0);
}

void drawUpdate(Gfx& g, const std::string& version, int percent) {
  g.fillScreen(pal::background);
  drawFrog(g, kScreenW / 2, 72, 84);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, 138, "Updating to " + version);
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 222,
       "Keep it plugged in. It restarts by itself.");
  const Rect& r = kProgress;
  g.fillRoundRect(r.x, r.y, r.w, r.h, 9, pal::outline);
  g.fillRoundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, 8, pal::surface);
  drawUpdateProgress(g, percent);
}

void drawFullMessage(Gfx& g, const std::string& title, const std::string& body) {
  g.fillScreen(pal::background);
  drawFrog(g, kScreenW / 2, 78, 90);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, 140, title);
  g.setFont(labelFont());
  int y = 166;
  for (const auto& line : wrapText(body, kScreenW - 40, 4, measureWith(g, labelFont()))) {
    text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, y, line);
    y += 16;
  }
}

namespace {
/** A colour check: these should look red, green and blue on cream. */
void drawSwatches(Gfx& g, int x, int y) {
  const uint32_t swatches[] = {0xff0000, 0x00b000, 0x0000ff};
  const char* names[] = {"R", "G", "B"};
  for (int i = 0; i < 3; i++) {
    g.fillRoundRect(x + i * 18, y, 15, 30, 4, swatches[i]);
    text(g, smallFont(), pal::text, lgfx::textdatum::top_center, x + i * 18 + 7, y + 33, names[i]);
  }
}
}  // namespace

Rect keepScreenRect() { return Rect{70, 150, 180, 44}; }

void drawKeepScreen(Gfx& g, const std::string& type) {
  g.fillScreen(pal::background);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_center, kScreenW / 2, 28, "Does this look right?");
  text(g, labelFont(), pal::muted, lgfx::textdatum::middle_center, kScreenW / 2, 52, "Screen type: " + type);
  drawSwatches(g, kScreenW / 2 - 25, 76);
  plainButton(g, keepScreenRect(), "Yes, keep it", pal::frog, pal::white);
}

void drawKeepScreenSeconds(Gfx& g, int seconds) {
  g.setFont(labelFont());
  g.setTextColor(pal::muted, pal::background);
  g.setTextDatum(lgfx::textdatum::middle_center);
  g.setTextPadding(kScreenW - 20);
  g.drawString(("If not, wait: it goes back in " + std::to_string(seconds) + " s").c_str(), kScreenW / 2, 216);
  g.setTextPadding(0);
}

Rect settingsItemRect(SettingsItem item) {
  // The update button across the top, then the rest two by two.
  constexpr int top = 107;
  constexpr int h = 31;
  constexpr int step = h + 2;
  if (item == SettingsItem::Update) return Rect{8, top, kScreenW - 16, h};
  const int index = static_cast<int>(item) - 1;
  const int column = index % 2;
  const int row = index / 2 + 1;
  const int w = (kScreenW - 8 * 2 - 6) / 2;
  return Rect{8 + column * (w + 6), top + row * step, w, h};
}

void drawSettingsUpdate(Gfx& g, const std::string& label, bool ready) {
  const Rect r = settingsItemRect(SettingsItem::Update);
  plainButton(g, r, fitText(label, r.w - 10, measureWith(g, labelFont())), ready ? pal::frog : pal::surface,
              ready ? pal::white : pal::text);
}

void drawSettings(Gfx& g, const SettingsModel& model) {
  g.fillScreen(pal::background);
  g.fillRect(0, 0, kScreenW, 26, pal::surface);
  g.drawFastHLine(0, 26, kScreenW, kBarLine);
  text(g, titleFont(), pal::text, lgfx::textdatum::middle_left, 8, 13, "Settings");
  text(g, smallFont(), pal::muted, lgfx::textdatum::middle_right, kScreenW - 8, 13, "Frog Deck " FW_VERSION);
  // What it is and where it's connected.
  g.setFont(labelFont());
  const auto measure = measureWith(g, labelFont());
  const int infoW = 246;
  int y = 38;
  const auto info = [&](const char* label, const std::string& value) {
    const std::string line = fitText(std::string(label) + value, infoW, measure);
    text(g, labelFont(), pal::text, lgfx::textdatum::middle_left, 8, y, line);
    y += 15;
  };
  info("Name: ", model.name + (model.kind.empty() ? "" : " (" + model.kind + ")"));
  info("Channel: ", model.channel.empty() ? "-" : model.channel);
  info("Wi-Fi: ", model.wifi);
  info("Link: ", model.link);
  text(g, smallFont(), pal::muted, lgfx::textdatum::middle_left, 8, y + 1,
       "Dots: Wi-Fi, server, OBS / Streamlabs, VTube Studio");
  // If these look wrong, try the other screen type or the swap.
  drawSwatches(g, 264, 34);
  // The options.
  const std::string labels[] = {
      model.update,
      "Screen: " + model.driver,
      std::string("Swap red/blue: ") + (model.swapColors ? "On" : "Off"),
      std::string("Flip screen: ") + (model.flip ? "On" : "Off"),
      "Recalibrate touch",
      "Set up Wi-Fi & link",
      "Back",
  };
  drawSettingsUpdate(g, model.update, model.updateReady);
  for (int i = 1; i < static_cast<int>(SettingsItem::Count); i++) {
    const Rect r = settingsItemRect(static_cast<SettingsItem>(i));
    const bool back = i == static_cast<int>(SettingsItem::Back);
    const std::string label = i == model.armed ? std::string("Tap again") : labels[i];
    plainButton(g, r, fitText(label, r.w - 10, measure), back || i == model.armed ? pal::frogLight : pal::surface,
                pal::text);
  }
}

// ── Pieces ──────────────────────────────────────────────────────────────────

void drawMask(Gfx& g, const IconMask* mask, int x, int y, uint32_t ink, uint32_t background) {
  if (!mask) return;
  const int size = mask->size;
  for (int row = 0; row < size; row++) {
    for (int col = 0; col < size; col++) {
      const uint8_t a = mask->alpha[row * size + col];
      if (a < 8) continue;
      g.drawPixel(x + col, y + row, a > 247 ? ink : blend(background, ink, a));
    }
  }
}

}  // namespace ui
}  // namespace fd
