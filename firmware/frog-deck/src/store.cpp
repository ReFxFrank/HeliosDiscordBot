#include "store.h"

#include <Preferences.h>

namespace store {

namespace {

constexpr const char* kNamespace = "frogdeck";

std::string readString(Preferences& prefs, const char* key) {
  if (!prefs.isKey(key)) return "";
  const String value = prefs.getString(key, "");
  return std::string(value.c_str());
}

}  // namespace

Settings load() {
  Settings settings;
  Preferences prefs;
  if (!prefs.begin(kNamespace, true)) return settings;  // nothing saved yet
  settings.ssid = readString(prefs, "ssid");
  settings.pass = readString(prefs, "pass");
  settings.link = readString(prefs, "link");
  settings.updatingTo = readString(prefs, "updating");
  settings.driverBefore = readString(prefs, "olddriver");
  settings.driver = board::driverFromStore(readString(prefs, "driver").c_str());
  settings.flip = prefs.getUChar("flip", 0) != 0;
  settings.swapRedBlue = prefs.getUChar("bgr", 0) != 0;
  if (prefs.isKey("cal") && prefs.getBytesLength("cal") == sizeof(settings.calibration)) {
    prefs.getBytes("cal", settings.calibration, sizeof(settings.calibration));
    settings.hasCalibration = true;
  }
  prefs.end();
  return settings;
}

void saveSetup(const std::string& ssid, const std::string& pass, const std::string& link, board::Driver driver,
               bool flip) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  prefs.putString("ssid", ssid.c_str());
  prefs.putString("pass", pass.c_str());
  prefs.putString("link", link.c_str());
  prefs.putString("driver", board::driverStore(driver));
  prefs.putUChar("flip", flip ? 1 : 0);
  prefs.end();
}

void saveDriver(board::Driver driver) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  prefs.putString("driver", board::driverStore(driver));
  prefs.end();
}

void tryDriver(board::Driver next, board::Driver now) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  // The way back is saved first: without it the new type isn't tried at all.
  if (prefs.putString("olddriver", board::driverStore(now)) > 0) prefs.putString("driver", board::driverStore(next));
  prefs.end();
}

void endDriverTrial() {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  if (prefs.isKey("olddriver")) prefs.remove("olddriver");
  prefs.end();
}

void resetScreenType() {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  for (const char* key : {"driver", "olddriver", "bgr"}) {
    if (prefs.isKey(key)) prefs.remove(key);
  }
  prefs.end();
}

void saveFlip(bool flip) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  prefs.putUChar("flip", flip ? 1 : 0);
  prefs.end();
}

void saveSwapRedBlue(bool swap) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  prefs.putUChar("bgr", swap ? 1 : 0);
  prefs.end();
}

void saveCalibration(const uint16_t calibration[8]) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  prefs.putBytes("cal", calibration, sizeof(uint16_t) * 8);
  prefs.end();
}

void saveUpdatingTo(const std::string& version) {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  if (!version.empty()) prefs.putString("updating", version.c_str());
  else if (prefs.isKey("updating")) prefs.remove("updating");
  prefs.end();
}

void clearCalibration() {
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  if (prefs.isKey("cal")) prefs.remove("cal");
  prefs.end();
}

}  // namespace store
