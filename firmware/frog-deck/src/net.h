#pragma once
#include <cstdint>
#include <string>

#include "fd_link.h"
#include "fd_model.h"

// Talking to our server, and only our server: /api/deck-device/<key>/
// {hello,deck,status,press} over HTTPS (Arduino-ESP32's built-in Mozilla CA
// bundle, one kept-alive TLS connection). It runs in its own FreeRTOS task on
// core 0 so the screen never waits on the network. The key is never logged.
namespace net {

enum class EventType : uint8_t {
  Toast,      // show `message` in `tone`
  PressDone,  // a press of `buttonId` came back (ok / warn / needsConfirm / message)
};

struct Event {
  EventType type = EventType::Toast;
  std::string buttonId;
  bool ok = false;
  bool warn = false;
  bool needsConfirm = false;
  fd::Tone tone = fd::Tone::Unknown;
  std::string message;
};

/** What the UI draws from; `sync` copies only what changed. */
struct View {
  uint32_t deckVersion = 0;
  uint32_t statusVersion = 0;
  uint32_t connVersion = 0;
  fd::Hello hello;
  fd::Deck deck;
  fd::Status status;
  /** The server dot: good after a 200, amber on a failure or 429, red after 2 failures or a 404. */
  fd::Tone server = fd::Tone::Unknown;
  /** The link answered 404: removed, rotated ("New link") or the deck is unavailable. */
  bool linkGone = false;
};

/** Starts the network task. `driver` is what hello reports ("st7789" / "ili9341"). */
void start(const fd::Link& link, const char* driver);

/** Queues a press (the UI ignores more taps on that button until its PressDone). */
void press(const std::string& buttonId, bool confirm);
/** Polls status now (after waking the screen). */
void pollNow();
/** While dimmed, status is polled every 10 s instead of every 2 s. */
void setDimmed(bool dimmed);

/** Copies what changed into `view`; true when anything did. */
bool sync(View& view);
/** The next event for the UI, if any. */
bool nextEvent(Event& event);

}  // namespace net
