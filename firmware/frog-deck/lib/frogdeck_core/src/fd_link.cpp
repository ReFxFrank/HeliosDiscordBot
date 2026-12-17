#include "fd_link.h"

#include <cstring>

namespace fd {

namespace {

bool isDigit(char c) { return c >= '0' && c <= '9'; }
bool isLowerAlnum(char c) { return (c >= 'a' && c <= 'z') || isDigit(c); }
bool isTokenChar(char c) {
  return (c >= 'A' && c <= 'Z') || isLowerAlnum(c) || c == '_' || c == '-';
}

std::string trim(const std::string& text) {
  size_t start = 0;
  size_t end = text.size();
  while (start < end && static_cast<unsigned char>(text[start]) <= ' ') start++;
  while (end > start && static_cast<unsigned char>(text[end - 1]) <= ' ') end--;
  return text.substr(start, end - start);
}

std::string lower(std::string text) {
  for (char& c : text)
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  return text;
}

bool startsWithNoCase(const std::string& text, const char* prefix) {
  const size_t n = std::strlen(prefix);
  if (text.size() < n) return false;
  return lower(text.substr(0, n)) == prefix;
}

// A DNS name or an IPv4 address: letters, digits, '-' and '.', no empty labels.
bool validHost(const std::string& host) {
  if (host.empty() || host.size() > 253) return false;
  if (host.front() == '.' || host.back() == '.' || host.front() == '-') return false;
  char previous = 0;
  for (char c : host) {
    if (!(isLowerAlnum(c) || c == '-' || c == '.')) return false;
    if (c == '.' && previous == '.') return false;
    previous = c;
  }
  return true;
}

}  // namespace

std::string Link::origin() const {
  std::string out = https ? "https://" : "http://";
  out += host;
  if ((https && port != 443) || (!https && port != 80)) {
    out += ':';
    out += std::to_string(port);
  }
  return out;
}

std::string Link::endpointUrl(const char* endpoint) const {
  return origin() + kApiPath + key + "/" + endpoint;
}

bool parseKey(const std::string& key, Link& out) {
  // <17-20 digits>-<10 of [a-z0-9]>-<32 of [A-Za-z0-9_-]>; the fixed tail
  // lengths make the split unambiguous even though tokens may contain '-'.
  const size_t tail = 1 + 10 + 1 + 32;
  if (key.size() < 17 + tail || key.size() > 20 + tail) return false;
  const size_t guildLength = key.size() - tail;
  for (size_t i = 0; i < guildLength; i++)
    if (!isDigit(key[i])) return false;
  if (key[guildLength] != '-') return false;
  for (size_t i = guildLength + 1; i < guildLength + 11; i++)
    if (!isLowerAlnum(key[i])) return false;
  if (key[guildLength + 11] != '-') return false;
  for (size_t i = guildLength + 12; i < key.size(); i++)
    if (!isTokenChar(key[i])) return false;
  out.key = key;
  out.guildId = key.substr(0, guildLength);
  out.deviceId = key.substr(guildLength + 1, 10);
  out.token = key.substr(guildLength + 12);
  return true;
}

bool parseLink(const std::string& text, Link& out, bool allowHttp) {
  const std::string link = trim(text);
  if (link.size() > 300) return false;
  Link parsed;
  size_t rest = 0;
  if (startsWithNoCase(link, "https://")) {
    parsed.https = true;
    parsed.port = 443;
    rest = 8;
  } else if (allowHttp && startsWithNoCase(link, "http://")) {
    parsed.https = false;
    parsed.port = 80;
    rest = 7;
  } else {
    return false;
  }
  // No query, hash, credentials, percent-escapes or spaces anywhere.
  for (size_t i = rest; i < link.size(); i++) {
    const char c = link[i];
    if (c == '?' || c == '#' || c == '@' || c == '%' || c == '\\' ||
        static_cast<unsigned char>(c) <= ' ' || static_cast<unsigned char>(c) > '~')
      return false;
  }
  const size_t slash = link.find('/', rest);
  if (slash == std::string::npos) return false;
  std::string authority = lower(link.substr(rest, slash - rest));
  const size_t colon = authority.find(':');
  if (colon != std::string::npos) {
    const std::string port = authority.substr(colon + 1);
    if (port.empty() || port.size() > 5) return false;
    unsigned long value = 0;
    for (char c : port) {
      if (!isDigit(c)) return false;
      value = value * 10 + static_cast<unsigned long>(c - '0');
    }
    if (value == 0 || value > 65535) return false;
    parsed.port = static_cast<uint16_t>(value);
    authority = authority.substr(0, colon);
  }
  if (!validHost(authority)) return false;
  parsed.host = authority;
  std::string path = link.substr(slash);
  if (path.compare(0, std::strlen(kApiPath), kApiPath) != 0) return false;
  std::string key = path.substr(std::strlen(kApiPath));
  if (!key.empty() && key.back() == '/') key.pop_back();
  if (!parseKey(key, parsed)) return false;
  out = parsed;
  return true;
}

std::string maskLink(const Link& link) {
  if (link.token.size() < 4) return link.host;
  return link.host + "/..." + link.token.substr(link.token.size() - 4);
}

}  // namespace fd
