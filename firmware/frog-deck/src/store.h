#pragma once
#include <cstdint>
#include <string>

#include "board.h"

// What the device keeps in NVS (namespace "frogdeck", FROG-DECK-DEVICE-API.md
// §8): ssid, pass, link, driver, flip, bgr, cal, updating, olddriver. The link is a secret: it is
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
  /** A new screen type is on trial: the one (as stored) to go back to unless it's kept. */
  std::string driverBefore;
};

Settings load();
void saveSetup(const std::string& ssid, const std::string& pass, const std::string& link, board::Driver driver,
               bool flip);
void saveDriver(board::Driver driver);
/** Switches to `next` on trial: start-up asks whether it looks right, else goes back to `now`. */
void tryDriver(board::Driver next, board::Driver now);
/** The trial is over: the saved screen type stays. */
void endDriverTrial();
/** Back to the default screen type and colour order; everything else stays. */
void resetScreenType();
void saveFlip(bool flip);
void saveSwapRedBlue(bool swap);
void saveCalibration(const uint16_t calibration[8]);
/** Forgets the touch calibration: the next start-up begins with the corner taps. */
void clearCalibration();
/** Remembers the version an update switched to; "" forgets it. */
void saveUpdatingTo(const std::string& version);

}  // namespace store
