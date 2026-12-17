#pragma once
#include <cstdint>
#include <string>

// The device link the dashboard's Devices card gives out:
//   https://<host>/api/deck-device/<guildId>-<deviceId>-<token>
// read the same way as parseDeckDeviceLink in packages/shared: https only
// (plain http only in a dev build, for a fake server on the LAN), no query,
// hash or credentials, an optional trailing "/". The key is a bearer secret:
// never print it in full (maskLink shows the host and its last 4 characters).
namespace fd {

constexpr const char* kApiPath = "/api/deck-device/";

struct Link {
  bool https = true;
  std::string host;       // lowercase
  uint16_t port = 443;
  std::string key;        // <guildId>-<deviceId>-<token>
  std::string guildId;
  std::string deviceId;
  std::string token;

  /** "https://host" (with ":port" when it isn't the default). */
  std::string origin() const;
  /** origin + /api/deck-device/<key>/<endpoint> */
  std::string endpointUrl(const char* endpoint) const;
};

/** Matches DECK_DEVICE_KEY: ^(\d{17,20})-([a-z0-9]{10})-([A-Za-z0-9_-]{32})$ */
bool parseKey(const std::string& key, Link& out);

/**
 * Reads a pasted link (whitespace around it is ignored). `allowHttp` lets a
 * dev build use plain http; release builds pass false.
 */
bool parseLink(const std::string& text, Link& out, bool allowHttp);

/** "thesleepyfroggo.com/...wxyz": the host and the token's last 4 characters. */
std::string maskLink(const Link& link);

}  // namespace fd
