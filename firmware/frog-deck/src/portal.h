#pragma once
#include <string>

#include "board.h"
#include "store.h"

// Setup: the device opens a WPA2 Wi-Fi "FrogDeck-XXXX" (password and QR on
// its screen) with a captive portal page that asks for the home Wi-Fi, the
// device link (pasted from the dashboard's Devices card), the screen type and
// the flip. Saving restarts the device; Cancel (when it was set up before)
// restarts it unchanged. FROG-DECK-DEVICE-API.md §8.
namespace portal {

/** Never returns: the device restarts after Save or Cancel. `note`: shown on screen (e.g. why setup opened). */
[[noreturn]] void run(board::Display& display, const store::Settings& current, const std::string& note);

}  // namespace portal
