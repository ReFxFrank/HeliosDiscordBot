#pragma once
#include <cstdint>
#include <string>

#include "board.h"

// What the device keeps in NVS (namespace "frogdeck", FROG-DECK-DEVICE-API.md
// §8): ssid, pass, link, driver, flip, bgr, cal, updating. The link is a secret: it is
// only ever read back to make requests, never printed or shown in full.
namespace store {

struct Settings {
  std::string ssid;
  std::string pass;
  std::string link;
  board::Driver driver = board::Driver::St7789Cyd2Usb;
  bool flip = false;
  bool swapRedBlue = false;
  bool hasCalibration = false;
  uint16_t calibration[8] = {0};
  /** The version a wireless update just switched to, until the device has said how it went. */
  std::string updatingTo;
};

Settings load();
void saveSetup(const std::string& ssid, const std::string& pass, const std::string& link, board::Driver driver,
               bool flip);
void saveDriver(board::Driver driver);
void saveFlip(bool flip);
void saveSwapRedBlue(bool swap);
void saveCalibration(const uint16_t calibration[8]);
/** Forgets the touch calibration: the next start-up begins with the corner taps. */
void clearCalibration();
/** Remembers the version an update switched to; "" forgets it. */
void saveUpdatingTo(const std::string& version);

}  // namespace store
