#include "fd_update.h"

#include <ArduinoJson.h>

namespace fd {

namespace {

bool isDigit(char c) { return c >= '0' && c <= '9'; }
bool isAlnum(char c) { return isDigit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }

struct Parts {
  int numbers[3] = {0, 0, 0};
  std::string pre;  // after "-", without any "+build"
};

bool split(const std::string& version, Parts& out) {
  size_t at = 0;
  for (int i = 0; i < 3; i++) {
    const size_t start = at;
    while (at < version.size() && isDigit(version[at])) {
      out.numbers[i] = out.numbers[i] * 10 + (version[at] - '0');
      at++;
      if (at - start > 3) return false;
    }
    if (at == start) return false;
    if (i < 2) {
      if (at >= version.size() || version[at] != '.') return false;
      at++;
    }
  }
  if (at == version.size()) return true;
  const char mark = version[at];
  if (mark != '-' && mark != '+') return false;
  const std::string rest = version.substr(at + 1);
  if (rest.empty() || rest.size() > 20) return false;
  for (char c : rest)
    if (!isAlnum(c) && c != '.' && c != '-') return false;
  if (mark == '-') out.pre = rest;
  return true;
}

// A plain file name: nothing that could lead out of the firmware folder.
bool isFileName(const std::string& name) {
  if (name.size() < 5 || name.size() > 80 || !isAlnum(name.front())) return false;
  for (char c : name)
    if (!isAlnum(c) && c != '.' && c != '-' && c != '_' && c != '+') return false;
  if (name.find("..") != std::string::npos) return false;
  return name.compare(name.size() - 4, 4, ".bin") == 0;
}

bool isSha256(const std::string& hash) {
  if (hash.size() != 64) return false;
  for (char c : hash)
    if (!isDigit(c) && !(c >= 'a' && c <= 'f')) return false;
  return true;
}

std::string text(JsonVariantConst value) {
  return value.is<const char*>() ? std::string(value.as<const char*>()) : std::string();
}

}  // namespace

bool isVersion(const std::string& version) {
  Parts parts;
  return split(version, parts);
}

int compareVersions(const std::string& a, const std::string& b) {
  Parts left;
  Parts right;
  split(a, left);
  split(b, right);
  for (int i = 0; i < 3; i++)
    if (left.numbers[i] != right.numbers[i]) return left.numbers[i] < right.numbers[i] ? -1 : 1;
  if (left.pre == right.pre) return 0;
  if (left.pre.empty()) return 1;
  if (right.pre.empty()) return -1;
  return left.pre < right.pre ? -1 : 1;
}

bool parseUpdate(const char* json, size_t length, UpdateInfo& out) {
  out = UpdateInfo{};
  if (!json || length == 0) return false;
  JsonDocument doc;
  if (deserializeJson(doc, json, length)) return false;
  if (!doc.is<JsonObjectConst>()) return false;
  UpdateInfo info;
  info.version = text(doc["version"]);
  info.path = text(doc["path"]);
  info.sha256 = text(doc["sha256"]);
  if (!doc["size"].is<uint32_t>()) return false;
  info.size = doc["size"].as<uint32_t>();
  if (!isVersion(info.version) || !isFileName(info.path) || !isSha256(info.sha256)) return false;
  if (info.size < kUpdateSizeMin || info.size > kUpdateSizeMax) return false;
  info.valid = true;
  out = info;
  return true;
}

}  // namespace fd
