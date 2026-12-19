#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

// Wireless updates: the small ota.json the site publishes next to the firmware
// (build.mjs writes it) and the version comparison. The download itself is in
// src/net.cpp. FROG-DECK-DEVICE-API.md §10.
namespace fd {

/** Where the firmware files are on our site (DECK_DEVICE_FIRMWARE_DIR). */
constexpr const char* kFirmwarePath = "/firmware/frog-deck/";
constexpr const char* kUpdateFile = "ota.json";
/** An app slot in min_spiffs.csv. */
constexpr uint32_t kUpdateSizeMax = 0x1E0000;
/** Smaller than this isn't a firmware. */
constexpr uint32_t kUpdateSizeMin = 0x10000;

struct UpdateInfo {
  bool valid = false;
  std::string version;
  std::string path;    // a file name in kFirmwarePath, never a path or a URL
  uint32_t size = 0;
  std::string sha256;  // 64 lowercase hex digits
};

/** "1.2.3", with an optional "-beta.1" or "+build" (DECK_DEVICE_FIRMWARE_VERSION). */
bool isVersion(const std::string& version);
/** Below 0, 0 or above 0, like strcmp. A "-beta" comes before its release; "+build" is ignored. */
int compareVersions(const std::string& a, const std::string& b);
/** Reads ota.json; false (and `out` invalid) when anything about it is off. */
bool parseUpdate(const char* json, size_t length, UpdateInfo& out);

}  // namespace fd
