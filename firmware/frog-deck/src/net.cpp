#include "net.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <WiFi.h>

#include <deque>
#include <mutex>

#include "fd_logic.h"
#include "fd_version.h"

#ifndef FD_ALLOW_HTTP
#define FD_ALLOW_HTTP 0
#endif

namespace net {

namespace {

using fd::Tone;
namespace timing = fd::timing;

enum class Outcome : uint8_t { Ok, BadRequest, Gone, Limited, Failed };

struct PressRequest {
  std::string buttonId;
  bool confirm;
};

// Shared between the task and the UI (guarded by `lock`).
std::mutex lock;
View shared;
std::deque<Event> events;
std::deque<PressRequest> presses;
bool pollRequested = false;
bool dimmed = false;
TaskHandle_t task = nullptr;

// The task's own state.
fd::Link link;
const char* driverName = "st7789";

void publishEvent(Event event) {
  std::lock_guard<std::mutex> guard(lock);
  if (events.size() >= 8) events.pop_front();
  events.push_back(std::move(event));
}

void toast(Tone tone, const std::string& message) {
  Event event;
  event.type = EventType::Toast;
  event.tone = tone;
  event.message = message;
  publishEvent(std::move(event));
}

void setConn(Tone server, bool gone) {
  std::lock_guard<std::mutex> guard(lock);
  if (shared.server == server && shared.linkGone == gone) return;
  shared.server = server;
  shared.linkGone = gone;
  shared.connVersion++;
}

class Client {
 public:
  void begin() {
    tls_.useBuiltinCACertBundle();
    tls_.setHandshakeTimeout(10);
    http_.setReuse(true);
    http_.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    http_.setUserAgent("FrogDeck/" FW_VERSION);
    http_.setConnectTimeout(timing::connectTimeoutMs);
  }

  /** POSTs JSON to one endpoint; `body` gets the response, `retryAfter` the 429 wait. */
  Outcome post(const char* endpoint, const std::string& request, std::string& body, uint32_t timeoutMs,
               uint32_t& retryAfter) {
    body.clear();
    retryAfter = 0;
    const std::string url = link.endpointUrl(endpoint);
    bool begun = false;
    if (link.https) {
      begun = http_.begin(tls_, url.c_str());
    } else {
#if FD_ALLOW_HTTP
      begun = http_.begin(plain_, url.c_str());
#endif
    }
    if (!begun) {
      Serial.printf("[net] %s: can't start the request\n", endpoint);
      return Outcome::Failed;
    }
    static const char* headers[] = {"Retry-After"};
    http_.collectHeaders(headers, 1);
    http_.setTimeout(static_cast<uint16_t>(timeoutMs));
    http_.addHeader("Content-Type", "application/json");
    const int code = http_.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(request.data())), request.size());
    if (code <= 0) {
      // A transport error (DNS, TCP, TLS, timeout): drop the connection.
      Serial.printf("[net] %s: %s\n", endpoint, HTTPClient::errorToString(code).c_str());
      http_.end();
      drop();
      return Outcome::Failed;
    }
    const String text = http_.getString();
    body.assign(text.c_str(), text.length());
    if (code == 429) retryAfter = fd::retryAfterMs(http_.header("Retry-After").c_str());
    http_.end();
    if (code != 200) Serial.printf("[net] %s: HTTP %d\n", endpoint, code);
    switch (code) {
      case 200: return Outcome::Ok;
      case 400: return Outcome::BadRequest;
      case 404: return Outcome::Gone;
      case 429: return Outcome::Limited;
      default: return Outcome::Failed;
    }
  }

  void drop() {
    tls_.stop();
#if FD_ALLOW_HTTP
    plain_.stop();
#endif
  }

 private:
  NetworkClientSecure tls_;
#if FD_ALLOW_HTTP
  NetworkClient plain_;
#endif
  HTTPClient http_;
};

class Poller {
 public:
  void run() {
    client_.begin();
    uint32_t lastWifiCheck = 0;
    bool wifiWasUp = false;
    for (;;) {
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(40));
      const uint32_t now = millis();
      pending_.expire(now);
      const bool wifiUp = WiFi.status() == WL_CONNECTED;
      if (!wifiUp) {
        if (wifiWasUp || now - lastWifiCheck > 1000) {
          client_.drop();
          setConn(Tone::Unknown, linkGone_);
          lastWifiCheck = now;
        }
        wifiWasUp = false;
        failPressesOffline();
        continue;
      }
      if (!wifiWasUp) {
        // (Re)connected: ask for the state at once.
        wifiWasUp = true;
        nextStatus_ = now;
        backoff_.reset();
        hold_.clear();
      }
      PressRequest request;
      if (takePress(request)) {
        doPress(request);
        continue;
      }
      if (hold_.holding(now)) continue;
      if (linkGone_) {
        if (fd::reached(now, nextHello_)) doHello();
        continue;
      }
      if (!helloOk_) {
        doHello();
        continue;
      }
      if (needDeck_ || fd::reached(now, nextDeck_)) {
        doDeck();
        continue;
      }
      bool poll = false;
      {
        std::lock_guard<std::mutex> guard(lock);
        poll = pollRequested;
        pollRequested = false;
      }
      if (poll || pollNow_ || fd::reached(now, nextStatus_)) doStatus();
    }
  }

 private:
  bool takePress(PressRequest& request) {
    std::lock_guard<std::mutex> guard(lock);
    if (presses.empty()) return false;
    request = presses.front();
    presses.pop_front();
    return true;
  }

  void failPressesOffline() {
    PressRequest request;
    while (takePress(request)) pressFailed(request, "No Wi-Fi right now. Try again in a moment.");
  }

  void pressFailed(const PressRequest& request, const std::string& message) {
    Event event;
    event.type = EventType::PressDone;
    event.buttonId = request.buttonId;
    event.ok = false;
    event.tone = Tone::Bad;
    event.message = message;
    publishEvent(std::move(event));
  }

  /** The common reaction to a response (API §6 "How the device reacts"). */
  void react(Outcome outcome, uint32_t retryAfter) {
    const uint32_t now = millis();
    switch (outcome) {
      case Outcome::Ok:
        backoff_.reset();
        setConn(Tone::Good, false);
        break;
      case Outcome::BadRequest:
        // A firmware bug: logged, not retried; polling carries on.
        backoff_.reset();
        break;
      case Outcome::Limited:
        hold_.start(now, retryAfter);
        setConn(Tone::Warn, linkGone_);
        break;
      case Outcome::Failed: {
        hold_.start(now, backoff_.fail());
        setConn(backoff_.failures() >= 2 ? Tone::Bad : Tone::Warn, linkGone_);
        break;
      }
      case Outcome::Gone:
        linkGone_ = true;
        helloOk_ = false;
        nextHello_ = now + timing::goneRetryMs;
        setConn(Tone::Bad, true);
        break;
    }
  }

  void doHello() {
    std::string body;
    uint32_t retryAfter = 0;
    const Outcome outcome = client_.post("hello", fd::helloBody(FW_VERSION, driverName), body, timing::responseTimeoutMs,
                                         retryAfter);
    react(outcome, retryAfter);
    const uint32_t now = millis();
    if (outcome == Outcome::Gone) return;
    if (outcome == Outcome::BadRequest) {
      // The server didn't like our hello (a firmware bug); carry on without it.
      helloOk_ = true;
      needDeck_ = true;
      return;
    }
    if (outcome != Outcome::Ok) {
      if (linkGone_) nextHello_ = now + timing::goneRetryMs;
      return;
    }
    fd::Hello hello;
    if (!fd::parseHello(body.data(), body.size(), hello)) {
      Serial.println("[net] hello: unexpected answer");
      helloOk_ = true;
      needDeck_ = true;
      return;
    }
    statusMs_ = hello.pollStatusMs;
    deckMs_ = hello.pollDeckMs;
    helloOk_ = true;
    linkGone_ = false;
    needDeck_ = true;
    setConn(Tone::Good, false);
    std::lock_guard<std::mutex> guard(lock);
    shared.hello = hello;
    shared.deckVersion++;
  }

  void doDeck() {
    std::string body;
    uint32_t retryAfter = 0;
    const Outcome outcome = client_.post("deck", "{}", body, timing::responseTimeoutMs, retryAfter);
    react(outcome, retryAfter);
    const uint32_t now = millis();
    lastDeckAt_ = now;
    if (outcome == Outcome::BadRequest) {
      needDeck_ = false;
      nextDeck_ = now + deckMs_;
      return;
    }
    if (outcome != Outcome::Ok) return;
    needDeck_ = false;
    nextDeck_ = now + deckMs_;
    fd::Deck deck;
    if (!fd::parseDeck(body.data(), body.size(), deck)) {
      Serial.println("[net] deck: unexpected answer");
      return;
    }
    deckRev_ = deck.rev;
    std::lock_guard<std::mutex> guard(lock);
    shared.deck = std::move(deck);
    shared.deckVersion++;
  }

  void doStatus() {
    std::string body;
    uint32_t retryAfter = 0;
    const Outcome outcome =
        client_.post("status", fd::statusBody(pending_.ids()), body, timing::responseTimeoutMs, retryAfter);
    react(outcome, retryAfter);
    const uint32_t now = millis();
    pollNow_ = false;
    bool isDimmed = false;
    {
      std::lock_guard<std::mutex> guard(lock);
      isDimmed = dimmed;
    }
    nextStatus_ = now + (isDimmed ? timing::dimmedStatusMs : statusMs_);
    if (outcome != Outcome::Ok) return;
    fd::Status status;
    if (!fd::parseStatus(body.data(), body.size(), status)) {
      Serial.println("[net] status: unexpected answer");
      return;
    }
    // The deck changed: fetch it now (at most every 5 s, in case the server's
    // rev and deck ever disagree).
    if (status.rev != deckRev_ && now - lastDeckAt_ > 5000) needDeck_ = true;
    for (const auto& answer : status.answers) {
      if (!pending_.take(answer.pressId)) continue;
      toast(answer.ok ? Tone::Good : Tone::Bad, answer.message);
    }
    std::lock_guard<std::mutex> guard(lock);
    shared.status = std::move(status);
    shared.statusVersion++;
  }

  void doPress(const PressRequest& request) {
    if (linkGone_) {
      pressFailed(request, "This deck's link doesn't work any more.");
      return;
    }
    std::string body;
    uint32_t retryAfter = 0;
    const Outcome outcome = client_.post("press", fd::pressBody(request.buttonId, request.confirm), body,
                                         timing::pressTimeoutMs, retryAfter);
    react(outcome, retryAfter);
    switch (outcome) {
      case Outcome::Ok:
        break;
      case Outcome::Limited: {
        const std::string message = fd::parseErrorMessage(body.data(), body.size());
        pressFailed(request, message.empty() ? "That's a lot of presses. Wait a few seconds." : message);
        return;
      }
      case Outcome::Gone:
        pressFailed(request, "This deck's link doesn't work any more.");
        return;
      case Outcome::BadRequest:
        pressFailed(request, "That button can't be pressed.");
        return;
      case Outcome::Failed:
        pressFailed(request, "Couldn't reach the server. Try again.");
        return;
    }
    fd::PressResult result;
    if (!fd::parsePress(body.data(), body.size(), result)) {
      pressFailed(request, "Something went wrong. Try again in a moment.");
      return;
    }
    if (!result.pressId.empty()) {
      // Wait for the overlay's answer: poll status now, then as usual.
      pending_.add(result.pressId, millis());
      pollNow_ = true;
    }
    if (result.reason == "gone") needDeck_ = true;
    Event event;
    event.type = EventType::PressDone;
    event.buttonId = request.buttonId;
    event.ok = result.ok;
    event.warn = result.warn;
    event.needsConfirm = result.needsConfirm;
    event.tone = !result.ok ? Tone::Bad : result.warn ? Tone::Warn : Tone::Good;
    event.message = result.message;
    publishEvent(std::move(event));
  }

  Client client_;
  fd::Backoff backoff_;
  fd::PendingPresses pending_;
  std::string deckRev_;
  bool helloOk_ = false;
  bool linkGone_ = false;
  bool needDeck_ = true;
  bool pollNow_ = false;
  uint32_t statusMs_ = timing::statusMs;
  uint32_t deckMs_ = timing::deckMs;
  fd::Hold hold_;  // after a 429 or a failure: no polling until it ends
  uint32_t nextHello_ = 0;
  uint32_t nextDeck_ = 0;
  uint32_t nextStatus_ = 0;
  uint32_t lastDeckAt_ = 0;
};

Poller* poller = nullptr;

void taskMain(void*) {
  poller->run();
}

void wake() {
  if (task) xTaskNotifyGive(task);
}

}  // namespace

void start(const fd::Link& deviceLink, const char* driver) {
  if (task) return;
  link = deviceLink;
  driverName = driver;
  poller = new Poller();
  // TLS needs a deep stack; core 0 leaves the Arduino loop (UI) on core 1.
  xTaskCreatePinnedToCore(taskMain, "frogdeck-net", 16384, nullptr, 1, &task, 0);
}

void press(const std::string& buttonId, bool confirm) {
  {
    std::lock_guard<std::mutex> guard(lock);
    presses.push_back(PressRequest{buttonId, confirm});
  }
  wake();
}

void pollNow() {
  {
    std::lock_guard<std::mutex> guard(lock);
    pollRequested = true;
  }
  wake();
}

void setDimmed(bool value) {
  std::lock_guard<std::mutex> guard(lock);
  dimmed = value;
}

bool sync(View& view) {
  std::lock_guard<std::mutex> guard(lock);
  bool changed = false;
  if (view.deckVersion != shared.deckVersion) {
    view.deckVersion = shared.deckVersion;
    view.deck = shared.deck;
    view.hello = shared.hello;
    changed = true;
  }
  if (view.statusVersion != shared.statusVersion) {
    view.statusVersion = shared.statusVersion;
    view.status = shared.status;
    changed = true;
  }
  if (view.connVersion != shared.connVersion) {
    view.connVersion = shared.connVersion;
    view.server = shared.server;
    view.linkGone = shared.linkGone;
    changed = true;
  }
  return changed;
}

bool nextEvent(Event& event) {
  std::lock_guard<std::mutex> guard(lock);
  if (events.empty()) return false;
  event = std::move(events.front());
  events.pop_front();
  return true;
}

}  // namespace net
