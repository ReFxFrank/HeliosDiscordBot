#include "net.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Update.h>
#include <WiFi.h>
#include <esp_ota_ops.h>
#include <esp_task_wdt.h>

#include <algorithm>
#include <deque>
#include <memory>
#include <mutex>
#include <new>

#include "fd_logic.h"
#include "fd_update.h"
#include "fd_version.h"

#ifndef FD_ALLOW_HTTP
#define FD_ALLOW_HTTP 0
#endif

// Arduino would otherwise call a freshly updated version good as soon as it
// starts. Ours has to reach the server first (confirmFirmware below); until
// then any restart makes the bootloader go back to the version before.
extern "C" bool verifyRollbackLater() { return true; }

namespace net {

namespace {

using fd::Tone;
namespace timing = fd::timing;

enum class Outcome : uint8_t { Ok, BadRequest, Gone, Limited, Failed };

struct PressRequest {
  std::string buttonId;
  bool confirm;
};

// A TLS handshake is several seconds of solid maths on this chip, which starves
// core 0's idle task. The default 5 s task watchdog took that for a hang and
// restarted the board in a loop, so it gets longer than a handshake may take.
constexpr unsigned long kHandshakeTimeoutS = 30;
constexpr uint32_t kWatchdogMs = 45000;

constexpr uint32_t kUpdateFirstCheckMs = 20000;        // after start-up, once the deck is there
constexpr uint32_t kUpdateCheckMs = 6UL * 3600 * 1000;
constexpr uint32_t kUpdateRetryMs = 15UL * 60 * 1000;  // after a check that failed
constexpr uint32_t kUpdateStallMs = 20000;             // no data for this long ends a download
constexpr size_t kUpdateFileMax = 2048;                // ota.json
constexpr uint32_t kProveItMs = 10UL * 60 * 1000;      // a new version has this long to reach the server

// Shared between the task and the UI (guarded by `lock`).
std::mutex lock;
View shared;
std::deque<Event> events;
std::deque<PressRequest> presses;
bool pollRequested = false;
bool updateCheckRequested = false;
bool updateInstallRequested = false;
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

void setUpdate(UpdatePhase phase, const std::string& version = "", const std::string& problem = "") {
  std::lock_guard<std::mutex> guard(lock);
  shared.update = phase;
  shared.updateTo = version;
  shared.updateProblem = problem;
  shared.updatePercent = 0;
  shared.updateChange++;
}

void setUpdatePercent(int percent) {
  std::lock_guard<std::mutex> guard(lock);
  if (shared.updatePercent == percent) return;
  shared.updatePercent = percent;
  shared.updateChange++;
}

// True while this is a wirelessly installed version that hasn't reached the server yet.
bool unproven = false;

void readUnproven() {
  esp_ota_img_states_t state = ESP_OTA_IMG_UNDEFINED;
  unproven = esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK &&
             state == ESP_OTA_IMG_PENDING_VERIFY;
  if (unproven) Serial.println("[update] new version: it has to reach the server to be kept");
}

/** The server answered: this version works, so it stays. */
void confirmFirmware() {
  if (!unproven) return;
  unproven = false;
  const bool ok = esp_ota_mark_app_valid_cancel_rollback() == ESP_OK;
  Serial.println(ok ? "[update] it reached the server: kept" : "[update] couldn't mark it as good");
}

class Client {
 public:
  void begin() {
    tls_.useBuiltinCACertBundle();
    tls_.setHandshakeTimeout(kHandshakeTimeoutS);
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
    if (!beginUrl(link.endpointUrl(endpoint))) {
      Serial.printf("[net] %s: can't start the request\n", endpoint);
      return Outcome::Failed;
    }
    static const char* headers[] = {"Retry-After"};
    http_.collectHeaders(headers, 1);
    http_.setTimeout(static_cast<uint16_t>(timeoutMs));
    http_.addHeader("Content-Type", "application/json");
    const bool reused = link.https && tls_.connected();
    const uint32_t started = millis();
    const int code = http_.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(request.data())), request.size());
    if (code <= 0) {
      // A transport error (DNS, TCP, TLS, timeout): drop the connection.
      Serial.printf("[net] %s: %s\n", endpoint, HTTPClient::errorToString(code).c_str());
      http_.end();
      drop();
      return Outcome::Failed;
    }
    if (link.https && !reused) {
      Serial.printf("[net] %s: new secure connection, answered in %u ms\n", endpoint,
                    static_cast<unsigned>(millis() - started));
    }
    confirmFirmware();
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

  /** GETs a small file of our site into `body`; the HTTP code, or 0 or less when there was no answer. */
  int getText(const std::string& url, std::string& body, size_t max) {
    body.clear();
    const int code = openGet(url);
    const int size = http_.getSize();
    if (code == 200 && size <= static_cast<int>(max)) {
      const String text = http_.getString();
      http_.end();
      if (text.length() > max) return -1;
      body.assign(text.c_str(), text.length());
      return code;
    }
    closeGet();  // whatever else it sent isn't read, so the connection can't be reused
    return code == 200 ? -1 : code;
  }

  /** Starts a GET; its data then comes from stream(). Always end it with closeGet(). */
  int openGet(const std::string& url) {
    if (!beginUrl(url)) return 0;
    http_.setTimeout(static_cast<uint16_t>(timing::responseTimeoutMs));
    return http_.GET();
  }
  int size() { return http_.getSize(); }
  NetworkClient* stream() { return http_.getStreamPtr(); }
  void closeGet() {
    http_.end();
    drop();
  }

  void drop() {
    tls_.stop();
#if FD_ALLOW_HTTP
    plain_.stop();
#endif
  }

 private:
  bool beginUrl(const std::string& url) {
    if (link.https) return http_.begin(tls_, url.c_str());
#if FD_ALLOW_HTTP
    return http_.begin(plain_, url.c_str());
#else
    return false;
#endif
  }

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
      if (unproven && now > kProveItMs) {
        Serial.println("[update] it never reached the server: going back to the version before");
        unproven = false;
        esp_ota_mark_app_invalid_rollback_and_reboot();
      }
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
      if (takeFlag(updateInstallRequested)) {
        installUpdate();
        continue;
      }
      if (hold_.holding(now)) continue;
      // The deck comes first; a link that's gone doesn't stop updates.
      if (linkGone_ || (helloOk_ && !needDeck_)) {
        if (takeFlag(updateCheckRequested) || fd::reached(now, nextUpdate_)) {
          checkUpdate();
          continue;
        }
      }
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
      if (takeFlag(pollRequested) || pollNow_ || fd::reached(now, nextStatus_)) doStatus();
    }
  }

 private:
  /** Reads and clears a request from the UI. */
  bool takeFlag(bool& flag) {
    std::lock_guard<std::mutex> guard(lock);
    const bool was = flag;
    flag = false;
    return was;
  }

  /** Reads the site's ota.json. Its answers never touch the link or the server dot. */
  void checkUpdate() {
    setUpdate(UpdatePhase::Checking);
    std::string body;
    const int code = client_.getText(link.origin() + fd::kFirmwarePath + fd::kUpdateFile, body, kUpdateFileMax);
    fd::UpdateInfo info;
    const bool read = code == 200 && fd::parseUpdate(body.data(), body.size(), info);
    nextUpdate_ = millis() + (read || code == 404 ? kUpdateCheckMs : kUpdateRetryMs);
    if (!read) {
      Serial.printf("[update] couldn't check (%d)\n", code);
      setUpdate(UpdatePhase::Unknown);
      return;
    }
    offer_ = info;
    if (fd::compareVersions(info.version, FW_VERSION) > 0) {
      Serial.printf("[update] %s is available\n", info.version.c_str());
      setUpdate(UpdatePhase::Available, info.version);
    } else {
      setUpdate(UpdatePhase::UpToDate);
    }
  }

  void installUpdate() {
    if (!offer_.valid || fd::compareVersions(offer_.version, FW_VERSION) <= 0) return;
    bool live = false;
    {
      std::lock_guard<std::mutex> guard(lock);
      live = shared.status.valid && shared.status.live;
    }
    if (live) {
      setUpdate(UpdatePhase::Failed, offer_.version, "Wait until the stream is over.");
      return;
    }
    setUpdate(UpdatePhase::Installing, offer_.version);
    const uint32_t started = millis();
    const char* problem = download(offer_);
    client_.closeGet();
    if (problem) {
      Serial.printf("[update] failed: %s\n", problem);
      setUpdate(UpdatePhase::Failed, offer_.version, problem);
      nextUpdate_ = millis() + 5000;  // offer it again
      return;
    }
    Serial.printf("[update] %s is in place after %u s\n", offer_.version.c_str(),
                  static_cast<unsigned>((millis() - started) / 1000));
    setUpdate(UpdatePhase::Installed, offer_.version);
    for (;;) vTaskDelay(pdMS_TO_TICKS(1000));  // the UI restarts the device
  }

  /**
   * Writes the new version into the spare app slot. The running one is never
   * touched, and the switch only happens once the size, the SHA-256 and the
   * image itself check out. Returns what went wrong, or nullptr.
   */
  const char* download(const fd::UpdateInfo& info) {
    const int code = client_.openGet(link.origin() + fd::kFirmwarePath + info.path);
    if (code <= 0) return "Couldn't reach the site.";
    if (code != 200) return "The site doesn't have the file.";
    if (client_.size() != static_cast<int>(info.size)) return "The file has the wrong size.";
    NetworkClient* stream = client_.stream();
    constexpr size_t kChunk = 2048;
    std::unique_ptr<uint8_t[]> buffer(new (std::nothrow) uint8_t[kChunk]);
    if (!stream || !buffer) return "Not enough memory. Restart it and try again.";
    if (!Update.begin(info.size, U_FLASH)) return "Couldn't get the storage ready.";
    if (!Update.setSHA256(info.sha256.c_str())) {
      Update.abort();
      return "Couldn't check the file.";
    }
    size_t written = 0;
    uint32_t lastData = millis();
    while (written < info.size) {
      const int got = stream->read(buffer.get(), std::min<size_t>(kChunk, info.size - written));
      if (got > 0) {
        if (Update.write(buffer.get(), static_cast<size_t>(got)) != static_cast<size_t>(got)) {
          Update.abort();
          return "Couldn't save the file.";
        }
        written += static_cast<size_t>(got);
        lastData = millis();
        setUpdatePercent(static_cast<int>(static_cast<uint64_t>(written) * 100 / info.size));
      } else if (!stream->connected() || millis() - lastData > kUpdateStallMs) {
        Update.abort();
        return "The download stopped halfway.";
      }
      vTaskDelay(1);
    }
    if (!Update.end()) {
      return Update.getError() == UPDATE_ERROR_SHA256 ? "The file was damaged on the way."
                                                      : "The new version didn't pass its checks.";
    }
    return nullptr;
  }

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
  fd::UpdateInfo offer_;
  uint32_t nextUpdate_ = kUpdateFirstCheckMs;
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
  readUnproven();
  poller = new Poller();
  esp_task_wdt_config_t watchdog = {};
  watchdog.timeout_ms = kWatchdogMs;
  watchdog.idle_core_mask = 1 << 0;  // core 0 only, as Arduino sets it
  watchdog.trigger_panic = true;
  esp_task_wdt_reconfigure(&watchdog);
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

void checkUpdate() {
  {
    std::lock_guard<std::mutex> guard(lock);
    updateCheckRequested = true;
  }
  wake();
}

void installUpdate() {
  {
    std::lock_guard<std::mutex> guard(lock);
    updateInstallRequested = true;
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
  if (view.updateChange != shared.updateChange) {
    view.updateChange = shared.updateChange;
    view.update = shared.update;
    view.updateTo = shared.updateTo;
    view.updatePercent = shared.updatePercent;
    view.updateProblem = shared.updateProblem;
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
