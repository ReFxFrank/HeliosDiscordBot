#include "fd_layout.h"

#include <algorithm>

namespace fd {

namespace {

int gridColumns(int deckColumns) {
  int columns = deckColumns;
  if (columns > kMaxGridColumns) columns = kMaxGridColumns;
  if (columns < 1) columns = 1;
  return columns;
}

int gridOffsetX(const Grid& grid) {
  const int used = grid.columns * grid.buttonW + (grid.columns - 1) * kGridGap;
  return (kScreenW - 2 * kGridMargin - used) / 2;
}

std::string rtrim(std::string text) {
  while (!text.empty() && text.back() == ' ') text.pop_back();
  return text;
}

}  // namespace

Grid gridFor(int deckColumns, int buttonCount) {
  Grid grid;
  grid.columns = gridColumns(deckColumns);
  grid.rows = kRows;
  grid.perPage = grid.columns * grid.rows;
  const int count = buttonCount < 0 ? 0 : buttonCount;
  grid.pages = count == 0 ? 1 : (count + grid.perPage - 1) / grid.perPage;
  grid.buttonW = (kScreenW - 2 * kGridMargin - (grid.columns - 1) * kGridGap) / grid.columns;
  grid.buttonH = (kScreenH - kGridTop - kGridMargin - (grid.rows - 1) * kGridGap) / grid.rows;
  return grid;
}

Rect slotRect(const Grid& grid, int slot) {
  const int column = slot % grid.columns;
  const int row = slot / grid.columns;
  Rect rect;
  rect.x = kGridMargin + gridOffsetX(grid) + column * (grid.buttonW + kGridGap);
  rect.y = kGridTop + row * (grid.buttonH + kGridGap);
  rect.w = grid.buttonW;
  rect.h = grid.buttonH;
  return rect;
}

int slotAt(const Grid& grid, int x, int y) {
  if (y < kGridTop - 1 || y >= kScreenH || x < 0 || x >= kScreenW) return -1;
  const int left = kGridMargin + gridOffsetX(grid);
  int column = (x - left + kGridGap / 2) / (grid.buttonW + kGridGap);
  int row = (y - kGridTop + kGridGap / 2) / (grid.buttonH + kGridGap);
  if (x < left) column = 0;
  column = std::max(0, std::min(column, grid.columns - 1));
  row = std::max(0, std::min(row, grid.rows - 1));
  return row * grid.columns + column;
}

int pageOf(const Grid& grid, int buttonIndex) { return buttonIndex < 0 ? 0 : buttonIndex / grid.perPage; }

int indexAt(const Grid& grid, int page, int slot, int buttonCount) {
  if (slot < 0 || slot >= grid.perPage || page < 0) return -1;
  const int index = page * grid.perPage + slot;
  return index < buttonCount ? index : -1;
}

Rect toastRect(bool top) {
  Rect rect;
  rect.x = 10;
  rect.w = kScreenW - 20;
  rect.h = kToastH;
  rect.y = top ? kGridTop + 6 : kScreenH - kToastH - 6;
  return rect;
}

bool toastCovers(const Grid& grid, int slot) {
  if (slot < 0 || slot >= grid.perPage) return false;
  return slotRect(grid, slot).intersects(toastRect(false));
}

Rect gearRect(bool pageArrows) {
  const int w = pageArrows ? 32 : 60;
  return Rect{kScreenW - w, 0, w, kBarH + 6};
}
int onScreen(int at, int size) { return std::max(0, std::min(size - 1, at)); }
Rect setupActionRect() { return Rect{60, 194, 200, 40}; }
Rect pageNextRect() { return Rect{kScreenW - 32 - 42, 0, 40, kBarH + 6}; }
Rect pagePrevRect() { return Rect{kScreenW - 32 - 42 - 30 - 40, 0, 40, kBarH + 6}; }

namespace {
constexpr int kNavTouchH = kGridTop + 12;
}

Rect pagePrevTouch() {
  const Rect prev = pagePrevRect();
  const int middle = (prev.x + prev.w + pageNextRect().x) / 2;
  return Rect{prev.x - 8, 0, middle - (prev.x - 8), kNavTouchH};
}
Rect pageNextTouch() {
  const Rect prev = pagePrevTouch();
  const int left = prev.x + prev.w;
  return Rect{left, 0, gearRect().x - left, kNavTouchH};
}
Rect gearTouch(bool pageArrows) {
  Rect gear = gearRect(pageArrows);
  if (pageArrows) gear.h = kNavTouchH;
  return gear;
}

int iconSizeFor(int columns) { return columns <= 3 ? 30 : 24; }

std::string fitText(const std::string& text, int maxWidth, const MeasureText& measure) {
  if (measure(text) <= maxWidth) return text;
  std::string cut = text;
  while (!cut.empty()) {
    cut.pop_back();
    const std::string candidate = rtrim(cut) + "...";
    if (measure(candidate) <= maxWidth) return candidate;
  }
  return measure("...") <= maxWidth ? "..." : "";
}

std::vector<std::string> wrapText(const std::string& text, int maxWidth, int maxLines, const MeasureText& measure) {
  std::vector<std::string> lines;
  if (maxLines <= 0) return lines;
  // Split into words, breaking any word wider than a line.
  std::vector<std::string> words;
  size_t start = 0;
  while (start < text.size()) {
    while (start < text.size() && text[start] == ' ') start++;
    if (start >= text.size()) break;
    size_t end = text.find(' ', start);
    if (end == std::string::npos) end = text.size();
    std::string word = text.substr(start, end - start);
    while (measure(word) > maxWidth && word.size() > 1) {
      size_t take = word.size() - 1;
      while (take > 1 && measure(word.substr(0, take)) > maxWidth) take--;
      words.push_back(word.substr(0, take));
      word = word.substr(take);
    }
    words.push_back(word);
    start = end;
  }
  std::string line;
  bool overflow = false;
  for (const std::string& word : words) {
    const std::string candidate = line.empty() ? word : line + " " + word;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (!line.empty()) lines.push_back(line);
    line.clear();
    if (static_cast<int>(lines.size()) >= maxLines) {
      overflow = true;
      break;
    }
    line = word;
  }
  if (!overflow && !line.empty()) lines.push_back(line);
  if (overflow && !lines.empty()) {
    // Out of lines with words left over: the last line ends in "...".
    std::string& last = lines.back();
    last = fitText(last + "...", maxWidth, measure);
  }
  return lines;
}

ButtonLayout layoutButton(int w, int h, int iconSize, const std::string& label, const std::string& badgeWord,
                          const ButtonMetrics& metrics, const MeasureText& measure) {
  const int innerW = w - 2 * metrics.inset;
  const int innerH = h - 2 * metrics.inset - metrics.edgeBand;
  const int labelW = innerW - 2;
  const bool badge = !badgeWord.empty();
  const int badgeBlock = badge ? metrics.badgeH + 2 : 0;

  struct Option {
    bool icon;
    int lines;
  };
  const Option options[] = {{true, 2}, {false, 2}, {false, 1}};
  ButtonLayout layout;
  for (const Option& option : options) {
    if (option.icon && iconSize <= 0) continue;
    std::vector<std::string> lines = wrapText(label, labelW, option.lines, measure);
    const int iconBlock = option.icon ? iconSize + 3 : 0;
    const int height = badgeBlock + iconBlock + static_cast<int>(lines.size()) * metrics.lineH;
    const bool last = !option.icon && option.lines == 1;
    if (height > innerH && !last) continue;
    const int top = metrics.inset + std::max(0, (innerH - height) / 2);
    layout.badge = badge;
    if (badge) {
      const int pillW = std::min(innerW - 2, metrics.badgeTextW + 10);
      layout.badgeRect = Rect{(w - pillW) / 2, top, pillW, metrics.badgeH};
    }
    layout.iconSize = option.icon ? iconSize : 0;
    layout.iconX = (w - iconSize) / 2;
    layout.iconY = top + badgeBlock;
    layout.lines = std::move(lines);
    layout.lineH = metrics.lineH;
    layout.firstLineY = top + badgeBlock + iconBlock + metrics.lineH / 2;
    return layout;
  }
  return layout;
}

}  // namespace fd
