# Frog Deck device: the contract

Status: contract for the build, written 2026-12-17. The brief is
[FROG-DECK-DEVICE.md](./FROG-DECK-DEVICE.md). This file says exactly how
the three parts talk to each other:

- the server: `/api/deck-device/<key>/…`, the dashboard's Devices card and the
  installer page
- the firmware: `firmware/frog-deck/`
- the web installer: `/firmware/frog-deck/`

The types and zod schemas live in `packages/shared/src/twitchDeckDevice.ts`.
The config schema lives in `packages/shared/src/config/twitchChat.ts`
(`twitchDeckDeviceSchema`, `deck.devices`). Everything is exported from
`@refx/shared`. If this file and the code disagree, the code wins. Fix this
file when that happens.

The device only ever talks to our server, exactly like the website does. A
press goes device → `/api/deck-device/<key>/press` → `runDeckPress()` → a Bonk
overlay event → the overlay in her streaming app (Streamlabs Desktop or OBS,
plus VTube Studio) does the work.

---

## 1. Devices in the config

`twitchChat.deck.devices`: at most `TWITCH_DECK_DEVICES_MAX` (8) devices.
It defaults to `[]`, so configs saved before devices existed still parse.

| field       | type                   | rules                                                                                                    |
| ----------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `id`        | string                 | `DECK_DEVICE_ID`: exactly 10 of `[a-z0-9]`, random (no dashes)                                           |
| `name`      | string                 | trimmed, 1–24 chars (`TWITCH_DECK_DEVICE_NAME_MAX`), no control chars; unique per deck, case-insensitive |
| `kind`      | `'streamer' \| 'mods'` | defaults to `'streamer'`                                                                                 |
| `nonce`     | string                 | `DECK_DEVICE_NONCE`: 16–64 base64url chars. Use `randomBytes(16).toString('base64url')` (22 chars).      |
| `createdAt` | ISO string             | `new Date().toISOString()`                                                                               |

The two kinds:

- **`streamer`**: every button, like the dashboard deck.
- **`mods`**: only buttons with `mods: true` ("Mods can press"), and only while
  `deck.modsEnabled` ("Let mods use the deck") is on. Otherwise the device
  gets `off: true` and shows "The mods' deck is switched off." The viewer
  site and Twitch sign-in play no part here: the key is the permission.

The user owns a 2-pack: one `streamer` device for her, one `mods` device for a
mod.

Last seen and firmware version are **not** in the config. They live in Redis
(section 7).

### Rules for the server and dashboard (must)

1. **The device list belongs to the server.** Only the device actions change
   it: add, rename, new link, remove. When the deck editor saves the `deck`
   section (`saveTwitchSection(guildId, 'deck', …)`), keep the stored list:
   `deckKeepDevices(values.deck, current.deck)` in `saveTwitchSections`.
   Otherwise a stale tab could bring back a removed (revoked) device.
2. **Nonces never leave the server.**
   - Pages get `deckDevicesPublic(devices)` (no nonce). Pass a deck with
     `devices: []` to client components (`DeckEditor` gets the whole
     `config` today).
   - Check every place a Twitch config or deck goes to a page, mods' pages
     included: `/c/[channel]/deck`, `viewer-deck-actions.ts`,
     `modDeckStatus`, the dev previews, and `loadTwitchPage` users.
   - Audit logs: `applyModuleConfig` writes the whole `before`/`after`
     config, so run both through `withoutDeckDeviceNonces()` for
     `TWITCH_CHAT`.
   - Never log keys or nonces, and never put them in error reports.
3. **The device actions write their own audit entries** with `{id, name, kind}`
   only, never a nonce or a key: `twitch.deck.device_add`, `…_rename`,
   `…_new_link`, `…_remove`.

## 2. Keys and links

```
key  = <guildId>-<deviceId>-<token>        e.g. 123456789012345678-k3v9q2m7xa-Q2xX…(32 chars)
link = <origin>/api/deck-device/<key>      e.g. https://thesleepyfroggo.com/api/deck-device/123…
```

- **Token:** `HMAC-SHA256(overlayLinkSecret(), deckDeviceTokenMessage(guildId, deviceId, nonce))`,
  base64url, first 32 chars (`DECK_DEVICE_TOKEN_LENGTH`). The message is
  `deck-device:<guildId>:<deviceId>:<nonce>`.
  - The purpose is `'deck-device'` (`DECK_DEVICE_LINK_PURPOSE`), with the same
    secret as overlay links. No OverlayLink row is involved: the nonce plays
    the salt's part, one per device.
- **Shape:** `DECK_DEVICE_KEY` is
  `^(\d{17,20})-([a-z0-9]{10})-([A-Za-z0-9_-]{32})$`. `parseDeckDeviceKey`
  splits it. The fixed lengths keep the split unambiguous, even though tokens
  can contain `-`.
- **Checking a key:**
  1. Check the shape.
  2. Load the deck config and find the device by id.
  3. Recompute the token and compare it with `timingSafeEqual`.

  Any failure is a 404.

- **Revoking a key:**
  - "New link" sets a fresh nonce, so the old key stops working at once.
  - Remove deletes the device.
  - Nothing else changes another device's key.
- **Showing a link:**
  - The dashboard can always recompute the link (it isn't stored).
  - It shows the full link only in the dialog right after Add or New link,
    with a **Copy** button.
  - After that it shows `maskDeckDeviceLink(link)`:
    `https://thesleepyfroggo.com/api/deck-device/…wxyz`.
  - Build the link with `deckDeviceLink(origin, key)`, where `origin` is the
    canonical site, the same base the page uses for overlay links
    (`AUTH_URL`). The device doesn't follow redirects, so `www.` or a legacy
    host would fail.
- **Reading a pasted link:** `parseDeckDeviceLink(link)` reads a link the way
  the firmware does:
  - https only, or http for `localhost` / `*.localhost` (dev)
  - no query, hash or credentials
  - an optional trailing `/`
- **Middleware:** `/api/deck-device/` must skip dashboard auth and the
  `/dashboard` rewrites, like `/api/bonk/`. Don't add it to
  `LEGACY_OVERLAY_PREFIXES`: devices use the canonical host only.

## 3. Transport rules (all endpoints)

- **Requests:**
  - `POST <origin>/api/deck-device/<key>/<endpoint>`, where `<endpoint>` is
    one of `hello`, `deck`, `status`, `press` (`DECK_DEVICE_ENDPOINTS`).
  - Any other endpoint name is a 404. Next answers other methods with 405.
  - Request headers: `Content-Type: application/json`,
    `User-Agent: FrogDeck/<fw>`.
  - The body is JSON of at most 1024 bytes (`DECK_DEVICE_BODY_MAX`). An empty
    body counts as `{}`.
- **Responses:**
  - Headers: `Content-Type: application/json`, `Cache-Control: no-store`.
  - Unknown fields in a request are ignored (zod strips them), so new
    firmware can send more.
  - The device should also ignore response fields it doesn't know.
- **Text:**
  - All text sent to a device is **printable ASCII** (`deckDeviceText()`):
    curly quotes become `'` / `"`, `…` becomes `...`, dashes become `-`, and
    accents are dropped ("Café" → "Cafe").
  - Emoji and other scripts are left out.
  - The one exception is a button's `emoji` field (UTF-8), which firmware may
    ignore.
  - The server must run every message, label, name and scene through
    `deckDeviceText`. The shared press core's messages have curly quotes.

**Status codes:**

| code | when                                                                                                                                   | body                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 200  | handled, even a refused press (`ok:false`)                                                                                             | the endpoint's response                                                                     |
| 400  | body too big, not JSON, or fails the request schema                                                                                    | `{"ok":false,"reason":"invalid","message":"…"}`                                             |
| 404  | key badly shaped, HMAC wrong, device removed or nonce rotated, guild unknown, Twitch config missing or doesn't parse, unknown endpoint | **empty**, like the overlays (`new Response(null,{status:404})`)                            |
| 429  | per-IP or per-device limit (section 4)                                                                                                 | `{"ok":false,"reason":"rate_limited","message":"…"}` plus a `Retry-After: <seconds>` header |
| 5xx  | Redis or the database down, etc.                                                                                                       | anything; the device backs off                                                              |

**Order of checks on the server.** Nothing is read before step 2, so guessing
keys costs the guesser.

1. Method; body size.
2. Per-IP limit across all device endpoints (`DECK_DEVICE_IP_LIMITS`; the IP is
   hashed; fails open).
3. `parseDeckDeviceKey`, else 404.
4. `loadDeckConfig(guildId)`, else 404.
5. Find the device by id, else 404. Timing-safe token check, else 404.
6. Per-device limit for this endpoint (`DECK_DEVICE_LIMITS[endpoint]`). It
   fails open for hello, deck and status, and fails closed for press.
7. Parse the body with the endpoint's request schema, else 400.
8. Refresh last seen (section 7), then handle the request.

## 4. Rate limits

| what                         | limit                                                                                   | constant                                          |
| ---------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------- |
| per IP, all device endpoints | 396 / 60 s and 19,800 / hour (room for `TWITCH_DECK_DEVICES_MAX` devices on one router) | `DECK_DEVICE_IP_LIMITS`                           |
| per device: hello            | 6 / 60 s                                                                                | `DECK_DEVICE_LIMITS.hello`                        |
| per device: deck             | 12 / 60 s                                                                               | `DECK_DEVICE_LIMITS.deck`                         |
| per device: status           | 45 / 60 s (polling every 2 s is 30)                                                     | `DECK_DEVICE_LIMITS.status`                       |
| per device: press            | 30 / 60 s and 600 / hour                                                                | `DECK_DEVICE_LIMITS.press`                        |
| per channel, press bucket    | `DECK_PRESS_LIMIT` (10 / 5 s), **one bucket per device**                                | `deckDevicePressBucket(deviceId)` = `device:<id>` |

The press bucket is the one inside `runDeckPress` (`deps.allowed`). Devices
don't share the dashboard's or the mods' bucket, or each other's. When that
bucket is full, `runDeckPress` answers `reason:'rate_limited'`, sent as a
**200** press response with `ok:false`. The 429s are only for the endpoint
limits above. Reuse `takeViewerLimit` and `hashIp` from
`apps/web/lib/viewer-rate-limit.ts`.

## 5. Endpoints

In the examples, `K` = `123456789012345678-k3v9q2m7xa-Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5wxyz`.

### 5.1 `POST /api/deck-device/K/hello`

The device sends this at boot, after setup, and every 60 s while it's in the
"link doesn't work" state. The server records the firmware version and
driver.

```json
// request (deckDeviceHelloRequestSchema)
{ "fw": "1.0.0", "driver": "st7789" }
```

- `fw` matches `DECK_DEVICE_FIRMWARE_VERSION` (`1.0.0`, `1.2.3-beta.1`).
- `driver` is `"st7789"` or `"ili9341"` (`DECK_DEVICE_DRIVERS`).

```json
// 200 (deckDeviceHelloResponseSchema)
{
  "ok": true,
  "name": "Desk deck",
  "kind": "streamer",
  "channel": "thesleepyfroggo",
  "poll": { "status": 2000, "deck": 30000 }
}
```

- `channel` is the Twitch login, or `null`.
- `poll` gives the server's cadence in ms (`DECK_DEVICE_TIMING.statusMs` and
  `deckMs`). The firmware clamps status to ≥ 1000 and deck to ≥ 10000.
- The server writes `deckDeviceInfoKey(guildId, deviceId)` as
  `{"fw","driver","at"}` (epoch ms), with a TTL of
  `DECK_DEVICE_SEEN_TTL_SECONDS` (30 days).

### 5.2 `POST /api/deck-device/K/deck`

The device fetches this at start, every 30 s, and at once when status's
`rev` differs from the one it has drawn. Request body: `{}`.

```json
// 200 (deckDeviceDeckResponseSchema); build it with deckDeviceDeck(config.deck, device)
{
  "rev": "0f3a9c51e2b7d4",
  "name": "Desk deck",
  "kind": "streamer",
  "columns": 4,
  "buttons": [
    {
      "id": "deck-chat",
      "label": "Just Chatting",
      "icon": "monitor",
      "emoji": null,
      "color": "#a9cf8f",
      "edge": "#6f9e5d",
      "ink": "#2f3f22",
      "confirm": false
    },
    {
      "id": "deck-mic",
      "label": "Mic",
      "icon": "mic-off",
      "emoji": null,
      "color": "#fbf1de",
      "edge": "#d8c29d",
      "ink": "#4a2c24",
      "confirm": false
    },
    {
      "id": "deck-frog",
      "label": "Ribbit",
      "icon": null,
      "emoji": "🐸",
      "color": "#1b2a4a",
      "edge": "#131e35",
      "ink": "#fffaf0",
      "confirm": false
    },
    {
      "id": "deck-end",
      "label": "End Stream",
      "icon": "power",
      "emoji": null,
      "color": "#f4b9c4",
      "edge": "#c9848f",
      "ink": "#4a2c24",
      "confirm": true
    }
  ]
}
```

- **Buttons:** in the deck's order, at most 32. A `mods` device gets only its
  buttons.
  - `icon` is a key from section 9, or `null` when the button uses an emoji.
  - `emoji` is that emoji, or `null`. Firmware can't draw colour emoji, so it
    shows the label alone.
  - `label` is ASCII, 1–24 chars. A label with nothing printable becomes
    `Button <n>`.
  - `confirm: true`: Go Live / End Stream (section 6).
- **Colours:** lowercase `#rrggbb` strings. `color` is the face, `edge` the
  darker bottom edge, `ink` the text and icon colour. They come from
  `deckButtonColors()` (shared with the web deck: named colours use
  `DECK_SWATCHES`; a custom hex gets edge = face × 0.72 and dark or light ink
  by luminance). Convert to RGB565 on the device.
- **`rev`:** 14 hex chars, `deckDeviceRev()` (cyrb53) over everything else in
  the response. It changes when anything the device draws changes, and only
  then. A change to a button a `mods` device can't see leaves that device's
  rev alone.
- **Mods' deck off.** A `mods` device while `modsEnabled` is false gets this:
  ```json
  {
    "rev": "5be0c2a7f13d90",
    "name": "Mod deck",
    "kind": "mods",
    "columns": 4,
    "off": true,
    "buttons": []
  }
  ```
- **Size:** about 150 bytes per button, so 32 buttons come to about 5 KB.
  ArduinoJson with a 12 KB buffer is plenty.

### 5.3 `POST /api/deck-device/K/status`

The device polls this every 2 s while the screen is on and every 10 s while
it's dimmed.

```json
// request (deckDeviceStatusRequestSchema)
{ "ids": ["3f1c2a9e-1111-4222-8333-944455556666"] }
```

- `ids` holds the press ids this device is still waiting on: up to 8 (`DECK_OBS_RESULTS_MAX`),
  each `DECK_PRESS_ID`. It defaults to `[]`.
- This is the mods' deck's mechanism (`deckLive(status, buttons, pressIds)`):
  only answers to these ids come back. Press ids are random UUIDs, so one
  device can't read another's answers.
- This replaces the `since` idea in the first brief: the device already knows
  its own press ids.

```json
// 200 (deckDeviceStatusResponseSchema)
{
  "rev": "0f3a9c51e2b7d4",
  "overlay": true,
  "app": "streamlabs",
  "connected": true,
  "obs": { "tone": "good", "text": "Streamlabs" },
  "vts": { "tone": "good", "text": "VTube Studio" },
  "live": true,
  "scene": "Just Chatting",
  "lit": { "deck-chat": "on_air", "deck-mic": "unmuted", "deck-end": "live" },
  "answers": [
    {
      "pressId": "3f1c2a9e-1111-4222-8333-944455556666",
      "ok": true,
      "message": "Switched to Just Chatting."
    }
  ]
}
```

How the server builds it, with `buttons` = the device's buttons from
`deckButtonsForDevice(config.deck, device.kind)` and
`live = deckLive(await readStatus(guildId), buttons, ids)`:

| field       | from                                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rev`       | `deckDeviceDeck(config.deck, device).rev`                                                                                                                                                                                                                                |
| `off`       | `true` for a `mods` device while the mods' deck is off. Then nothing about her stream is sent: `overlay`, `connected` and `live` are `false`, `app` and `scene` are `null`, both pills are `{"tone":"warn","text":"Switched off"}`, `lit` is `{}` and `answers` is `[]`. |
| `overlay`   | `live.overlay`: the Bonk overlay is open (fresh heartbeat)                                                                                                                                                                                                               |
| `app`       | `live.app`: `"obs"`, `"streamlabs"` or `null`                                                                                                                                                                                                                            |
| `connected` | `live.obs === 'connected'`                                                                                                                                                                                                                                               |
| `obs`       | `deckObsLabel(live)`, text through `deckDeviceText` ("Overlay closed", "OBS not found"…)                                                                                                                                                                                 |
| `vts`       | `deckVtsLabel(live)`, likewise                                                                                                                                                                                                                                           |
| `live`      | `live.streaming`                                                                                                                                                                                                                                                         |
| `scene`     | `live.scene`, ASCII. It's null unless one of the device's buttons switches to that scene, so a mods' device never learns her other scene names.                                                                                                                          |
| `lit`       | for each of the device's buttons: `deckDeviceLitFromBadge(deckButtonState(button, live).badge)`, left out when null                                                                                                                                                      |
| `answers`   | `live.results`, mapped to `{pressId: r.id, ok: r.ok, message: deckDeviceText(r.message)}`                                                                                                                                                                                |

The lit codes (`DECK_DEVICE_LIT`), with the badge word to draw
(`DECK_DEVICE_LIT_WORDS`):

| code      | badge     | button lit (ring)? |
| --------- | --------- | ------------------ |
| `on_air`  | "On air"  | yes, green ring    |
| `muted`   | "Muted"   | yes, **red** ring  |
| `unmuted` | "On"      | no                 |
| `live`    | "Live"    | yes, **red** ring  |
| `offline` | "Offline" | no                 |
| `shown`   | "Shown"   | yes, green ring    |
| `hidden`  | "Hidden"  | no                 |
| `playing` | "Playing" | yes, green ring    |
| `paused`  | "Paused"  | no                 |

`DECK_DEVICE_LIT_ON` lists the codes that light a button, and
`DECK_DEVICE_LIT_ALERT` the ones that use the red ring. Firmware must draw an
unknown code as a badge with no ring.

### 5.4 `POST /api/deck-device/K/press`

```json
// request (deckDevicePressRequestSchema)
{ "buttonId": "deck-end", "confirm": true }
```

- `buttonId` is a saved button's id (`^[a-z0-9-]{1,40}$`).
- `confirm` defaults to `false`.
- The press names a button **only**. The server never takes an action from
  the device.

```json
// 200 (deckDevicePressResponseSchema)
{ "ok": true, "message": "Sent to Streamlabs.", "pressId": "3f1c2a9e-1111-4222-8333-944455556666" }
{ "ok": true, "message": "Sent, but the Bonk overlay isn't open in OBS or Streamlabs, so nothing will happen.", "warn": true }
{ "ok": false, "message": "Tap again to end the stream.", "needsConfirm": true, "reason": "confirm" }
{ "ok": false, "message": "Only the streamer can press that one.", "reason": "forbidden" }
{ "ok": false, "message": "The mods' deck is switched off.", "reason": "unavailable" }
{ "ok": false, "message": "That button isn't on the deck any more.", "reason": "gone" }
{ "ok": false, "message": "That's a lot of presses. Wait a few seconds.", "reason": "rate_limited" }
```

- `pressId` comes back only for OBS / Streamlabs presses. The device sends it
  in status `ids` until the answer arrives or 8 s pass
  (`DECK_DEVICE_TIMING.answerWaitMs`).
- `reason` is one of `DECK_DEVICE_PRESS_REASONS`.

**What the server does:**

1. `deckDevicePressTarget(config.deck, device.kind, buttonId)`. A refusal
   comes back as a 200 with its reason and message.
2. Call `runDeckPress`:
   ```ts
   runDeckPress({
     guildId,
     action: button.action,
     label: button.label,
     buttonId: button.id,
     confirm,
     config,
     who: { kind: 'device', deviceId, name, deviceKind },
   });
   ```
3. Add the new presser kind to `DeckPresser` in
   `apps/web/lib/frog-deck-press.ts`:
   `{ kind: 'device'; deviceId: string; name: string; deviceKind: DeckDeviceKind }`.
   For this kind:
   - **Rate bucket:** `deckDevicePressBucket(deviceId)`, not the
     dashboard's or the mods'.
   - **`by`:** `deckDeviceBy(name)`, which is `"Desk deck (device)"`, shown on
     the overlay's debug chip.
   - **Actor:** `deckDeviceActor(name)`, which is `"device:Desk deck"`.
   - **TwitchModLog:** write `kind: 'deck'` for every device press:
     `action` = the action type,
     `detail` = `Pressed “<label>” (<summary>) on the device “<name>”`, and
     `data` = `{ button, via: 'device', deviceId, deviceKind }`.
   - **Audit:** stream start or stop also writes `twitch.deck.stream_start`
     / `twitch.deck.stream_stop` with `userId: 'device:<deviceId>'` and
     `after: { button, label, device: name, deviceKind }`. `userId` is a
     plain string column with no foreign key.
   - **Mod-facing notes:** a `mods` device gets the mod wording from
     `deckPressNote` (audience `'mod'`); a `streamer` device gets the
     dashboard wording.
4. Map the `DeckPressResult` to the response:
   - `message` through `deckDeviceText`
   - `needsConfirm: true` when `reason === 'confirm'`
   - `warn`, `pressId` and `reason` as they are

## 6. The device's behaviour around the API

### Press and confirm flow

1. Tap a button with `confirm: false`.
   - Draw it pressed and send `press {buttonId}`.
   - While a press is in flight, more taps on that button are ignored. Other
     buttons still work, one request at a time.
2. Tap a button with `confirm: true`. The **first tap sends nothing**:
   - The button arms: red ring pulse, face `#fbd0c6`, edge `#d9867a`, label
     "Tap again".
   - It stays armed for 3 s (`DECK_DEVICE_TIMING.armMs`).
   - Tapping anything else, or the 3 s running out, disarms it quietly.
3. A second tap on the armed button within 3 s sends
   `press {buttonId, confirm: true}`.
4. If a press ever comes back with `needsConfirm`, arm that button as in
   step 2. That happens when the deck changed and the device's copy was stale.
5. **Toast:** show the response's `message` at once, then hide it after about
   3 s.
   - Green when `ok && !warn`, amber when `warn`, red when `!ok`.
   - A `reason` of `gone` also fetches the deck again.
6. **Answers:** if `pressId` came back, poll status right away and then on the
   normal cadence with `ids` including it.
   - When `answers` contains it, show that message as a toast (green if `ok`,
     red if not) and drop the id.
   - Drop it quietly after 8 s.

### Polling and backoff (`DECK_DEVICE_TIMING`)

| what      | when                                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| hello     | boot; after setup; every 60 s while in the "link doesn't work" state                                             |
| status    | every 2 s with the screen on (hello's `poll.status`); every 10 s while dimmed; at once after a press and on wake |
| deck      | after hello; every 30 s (hello's `poll.deck`); at once when status `rev` ≠ drawn rev                             |
| backlight | dims after 10 min without a touch; the first touch while dimmed only wakes the screen (it never presses)         |

How the device reacts to each response:

| response          | device reaction                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 200               | server dot green; reset the backoff                                                                                              |
| 400               | a firmware bug: log it to serial and don't retry that request; status polling carries on                                         |
| 404               | stop polling and show "This deck's link doesn't work." with a "Set up Wi-Fi & link" button. Hello every 60 s; on a 200, carry on |
| 429               | wait `Retry-After` seconds (default 10); server dot amber                                                                        |
| 5xx, timeout, TLS | back off 2 → 4 → 8 … 60 s (`backoffMinMs` / `backoffMaxMs`); server dot amber, red after 2 failures in a row                     |
| Wi-Fi lost        | Wi-Fi dot red; reconnect with the same backoff; keep the last deck drawn and grey it out                                         |

- **Timeouts:** connect 5 s; TLS handshake 30 s; response 8 s; press 12 s (a "say in chat" press
  waits up to 2.5 s for the bot).
- **Connections:** keep one TLS connection alive and reuse it
  (`HTTPClient::setReuse(true)`). A TLS handshake takes about 6 s of CPU on
  the board and a lot of heap.
- **TLS:** HTTPS with certificate validation against the Arduino-ESP32 CA
  bundle (`x509_crt_bundle`). The site sits behind Cloudflare.
- **Redirects:** never follow them.
- **Plain http:** only allowed for `localhost` or a LAN IP in a dev build,
  for a fake server.

### Screen (landscape 320 × 240)

- **Status bar:** 22 px along the top, in cream surface `#fffaf0`. Left to
  right:
  - four dots: Wi-Fi, server, app (`obs.tone`), VTube Studio (`vts.tone`)
  - a red "LIVE" pill when `live`
  - the device name
  - a "Mods' deck" badge for `kind: 'mods'`
  - page arrows with "n/m" (page n of m)
  - the gear in the top-right corner
- **Grid:** below the status bar. Columns = `min(columns, 4)`, 3 rows, so a
  page holds 9 or 12 buttons. Page with a swipe or edge arrows when there are
  more buttons.
- **Buttons:** rounded rectangles with
  - the face in `color`, a 3–4 px bottom band in `edge` and a `#4a2c24`
    outline
  - the icon (tinted `ink`) above the label (`ink`, up to 2 lines)
  - the lit ring and badge from section 5.3
- **Off:** when `off`, show a lock icon, the title "The mods' deck is switched
  off." and the second line "The streamer can switch it on from the Frog Deck
  page on the dashboard." on cream. A mods' device also shows amber app and
  VTube dots ("Switched off") while the mods' deck is off.

Palette (from `apps/web/components/twitch/deck/deck.css`):

| use             | colour    |
| --------------- | --------- |
| background      | `#fbf3e4` |
| surface         | `#fffaf0` |
| outline         | `#4a2c24` |
| text            | `#2b1a15` |
| green ring      | `#3f6b36` |
| red ring / live | `#c0392b` |
| dot: good       | `#4f9a3f` |
| dot: warn       | `#e0a32e` |
| dot: bad        | `#c0392b` |
| dot: unknown    | `#c9b79a` |

Never show the key in full. The settings screen shows the link's host and
`…` + the last 4 characters of the token.

## 7. Last seen and firmware (Redis)

| key                                                        | value                                                   | written                               |
| ---------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------- |
| `deckDeviceSeenKey(g, d)` = `frogdeck:device:seen:<g>:<d>` | epoch ms, as a string                                   | every good call (step 8 of section 3) |
| `deckDeviceInfoKey(g, d)` = `frogdeck:device:info:<g>:<d>` | JSON `{fw, driver, at}`, read with `readDeckDeviceInfo` | hello                                 |

Both keys use `EX DECK_DEVICE_SEEN_TTL_SECONDS` (30 days). Remove deletes both.
The Devices card shows:

- the kind
- last seen ("2 min ago" or "Never")
- the firmware version and driver
- Rename, New link and Remove

## 8. Setup (captive portal) and settings

When the device has no saved Wi-Fi or link (first boot), or after the setup
gesture:

1. **Touch calibration** on first boot only, or when asked from settings: tap
   the 4 corners. It's stored in NVS.
2. **Setup Wi-Fi.** The device opens a Wi-Fi network **`FrogDeck-XXXX`**
   (`DECK_DEVICE_AP_PREFIX` + the last 4 hex digits of the MAC, uppercase).
   - It's WPA2, with an 8-character password shown on the screen (new each
     time setup opens), plus a QR code to join it
     (`WIFI:T:WPA;S:FrogDeck-XXXX;P:<pw>;;`).
   - The screen reads roughly: "On your phone, join FrogDeck-XXXX, then follow
     the page that opens."
3. **Setup page.** The captive portal page (DNS answers every name with the
   device, so phones pop it open; http://192.168.4.1 works too) asks for:
   - **Wi-Fi network:** a scanned list, with a field for a hidden network name.
   - **Wi-Fi password**.
   - **Device link:** paste it from the dashboard's Devices card (Copy). It's
     checked for shape on the device, the same as `parseDeckDeviceLink`.
   - **Screen type:** three radio choices: "ST7789 (most 2-USB boards)" (the
     default), "ILI9341" and "ST7789, other setup".
   - **Redo the touch setup (corner taps) after the restart:** a checkbox that
     clears the saved calibration.
   - **Flip screen 180°**, for the case's USB side.
   - **Save.** The device restarts, joins Wi-Fi, says hello and shows the deck,
     or the error ("Wrong Wi-Fi password", "That link doesn't work").
4. **Opening setup again:**
   - a long press (5 s) on the gear opens **Settings**, or
   - holding **BOOT** while the frog splash shows (the first ~2 s after power-on) opens setup straight away. Holding it while plugging in starts the ESP32 flashing mode instead.
5. **The Settings screen shows:**
   - the firmware version and R, G, B colour swatches (they should look red,
     green and blue)
   - items: the update button (§10), **Screen: <type>** (cycles ST7789, ILI9341, ST7789 alt),
     **Swap red/blue**, **Flip screen**, **Recalibrate touch**,
     **Set up Wi-Fi & link** (opens the portal) and **Back**
   - Screen, Swap red/blue and Flip screen save and restart the device.
   - Recalibration can also be started by holding a finger for about 1.5 s on
     the splash, or with the setup page's checkbox.

Suggested NVS layout (namespace `frogdeck`): `ssid`, `pass`, `link`, `driver`
(`st7789`, `ili9341` or `st7789n`), `flip` (0 or 1), `bgr` (swap red/blue,
0 or 1), `cal` (the touch calibration blob), `updating` (the version an update
switched to). Hello only ever reports
`st7789` or `ili9341` (`st7789n` is reported as `st7789`).

- The default driver is ST7789 with its own init, not inverted (1.0.0's
  ILI9341-style init gave a mirrored, cut-off picture on the real board).
- The pins come from witnessmenow/ESP32-Cheap-Yellow-Display:
  - TFT on HSPI: MOSI 13, MISO 12, SCK 14, CS 15, DC 2, backlight 21
  - touch XPT2046 on VSPI: CLK 25, MOSI 32, MISO 39, CS 33, IRQ 36
  - BOOT on GPIO 0

## 9. Icons

A button's `icon` is one of these keys (`TWITCH_DECK_ICONS`). The web deck
draws them with lucide-react **0.469.0** (`apps/web/components/twitch/deck/deck-art.tsx`).
The firmware build rasterises the same lucide SVGs (`lucide-static@0.469.0`
file names below, or lucide-react's own icon nodes) into small alpha masks at
**build time**:

- sizes 24 and 30 px (30 for 3-column decks, 24 for 4), 8-bit alpha, stroke width 2.4
- generated into a C header by a node script under `firmware/frog-deck/`
- tinted with the button's `ink` when drawn
- an unknown key or `icon: null` means no icon: centre the label alone

| key            | lucide file    | key           | lucide file      |
| -------------- | -------------- | ------------- | ---------------- |
| `radio`        | `radio`        | `heart`       | `heart`          |
| `power`        | `power`        | `heart-crack` | `heart-crack`    |
| `mic`          | `mic`          | `sparkles`    | `sparkles`       |
| `mic-off`      | `mic-off`      | `smile`       | `smile`          |
| `video`        | `video`        | `laugh`       | `laugh`          |
| `video-off`    | `video-off`    | `frown`       | `frown`          |
| `camera`       | `camera`       | `angry`       | `angry`          |
| `clapperboard` | `clapperboard` | `party`       | `party-popper`   |
| `monitor`      | `monitor`      | `moon`        | `moon`           |
| `eye`          | `eye`          | `coffee`      | `coffee`         |
| `eye-off`      | `eye-off`      | `clock`       | `clock`          |
| `music`        | `music`        | `megaphone`   | `megaphone`      |
| `play`         | `play`         | `message`     | `message-circle` |
| `pause`        | `pause`        | `gift`        | `gift`           |
| `skip`         | `skip-forward` | `zap`         | `zap`            |
| `volume`       | `volume-2`     | `gamepad`     | `gamepad-2`      |
| `volume-off`   | `volume-x`     | `leaf`        | `leaf`           |
| `refresh`      | `refresh-cw`   | `flower`      | `flower-2`       |
| `folder`       | `folder`       | `rain`        | `cloud-rain`     |
| `star`         | `star`         | `ghost`       | `ghost`          |

There are 40 keys. If `TWITCH_DECK_ICONS` grows, the icon script must fail
the build on a key it has no SVG for, so the firmware can't silently miss
one.

## 10. Firmware files and the web installer

- **Source:** `firmware/frog-deck/` (PlatformIO, Arduino framework, board
  `esp32dev`, 4 MB).
- **Build:** run in Docker (`python:3.12-slim` + `pip install platformio`,
  with `~/.platformio` cached in a named volume). `firmware/frog-deck/build.sh`
  (or `.mjs`) reproduces it.
- **Version:** semver, defined once in the firmware (`FW_VERSION`). It's sent
  in hello and is the manifest's `version`.
- **Output:** written to `apps/web/public/firmware/frog-deck/` (served at
  `/firmware/frog-deck/`, `DECK_DEVICE_FIRMWARE_DIR`):
  - `frog-deck-<version>.bin`: the merged factory image (bootloader,
    partitions, boot_app0 and the app) to flash at offset 0. Keep only the
    current version's bin there.
  - `manifest.json`: the ESP Web Tools manifest (`DECK_DEVICE_FIRMWARE_MANIFEST`):
    ```json
    {
      "name": "Frog Deck",
      "version": "1.0.0",
      "new_install_prompt_erase": true,
      "builds": [
        { "chipFamily": "ESP32", "parts": [{ "path": "frog-deck-1.0.0.bin", "offset": 0 }] }
      ]
    }
    ```
- **Reinstalling:** the merged image fills the NVS area, so installing again
  erases Wi-Fi, the link and the calibration. The installer page says to set
  the device up again afterwards.
- **Wireless updates (1.1.0 and later):** the build also writes
  `frog-deck-<version>.app.bin` (the app alone) and `ota.json`:
  ```json
  {
    "version": "1.1.0",
    "path": "frog-deck-1.1.0.app.bin",
    "size": 1501520,
    "sha256": "<64 hex digits>"
  }
  ```
  Both are public static files. The device reads
  `<origin>/firmware/frog-deck/ota.json` and offers a higher version in
  Settings; two taps install it, never by itself and not while she's live.
  `path` is a file name in that folder, nothing else. The new version is kept
  once it has had an answer from the server; otherwise the bootloader goes back
  to the old one. Details: firmware/frog-deck/README.md, "Wireless updates".
- **Installer page:** `/dashboard/twitch/deck/device`, i.e.
  `app/servers/[id]/twitch/deck/device/page.tsx`, with the same auth as the
  deck page. It's linked from the Devices card. It uses the `esp-web-tools`
  `<esp-web-install-button manifest="/firmware/frog-deck/manifest.json">`,
  client-only, and works in Chrome or Edge on a computer only (Web Serial).
  The steps:
  1. Plug the board into the computer with a **data** USB cable. Use one USB
     port of the board, not both.
  2. Click **Install** and pick the serial port. Erase when asked.
  3. On a phone, join the Wi-Fi **FrogDeck-XXXX** shown on the screen, with
     the password on the screen (or scan its QR).
  4. On the page that opens, pick the home Wi-Fi, type its password, paste
     the device link from the Devices card, and keep the screen type (ST7789)
     unless the colours look wrong.
  5. Power it from a 5 V USB wall charger. Some boards brown out on a weak
     PC port.

## 11. Shared helpers, at a glance

| helper / constant                                                                                                                                 | for                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `twitchDeckDeviceSchema`, `TwitchDeckDevice`                                                                                                      | the config entry                                                                                             |
| `TWITCH_DECK_DEVICES_MAX`, `TWITCH_DECK_DEVICE_NAME_MAX`, `DECK_DEVICE_KINDS`, `DECK_DEVICE_ID`, `DECK_DEVICE_NONCE`                              | limits and shapes                                                                                            |
| `deckDevicesPublic`, `withoutDeckDeviceNonces`, `deckKeepDevices`                                                                                 | keeping nonces in and devices server-owned                                                                   |
| `DECK_DEVICE_KEY`, `parseDeckDeviceKey`, `deckDeviceTokenMessage`, `deckDeviceKey`, `deckDeviceLink`, `parseDeckDeviceLink`, `maskDeckDeviceLink` | keys and links                                                                                               |
| `deckButtonsForDevice`, `deckDevicePressTarget`, `DECK_DEVICE_MESSAGES`                                                                           | the kind filter and the press gate                                                                           |
| `deckDeviceDeck`, `deckDeviceRev`                                                                                                                 | the deck response and its rev                                                                                |
| `deckDeviceText`                                                                                                                                  | ASCII text for the device                                                                                    |
| `DECK_DEVICE_LIT*`, `deckDeviceLitFromBadge`                                                                                                      | lit states                                                                                                   |
| `deckDeviceActor`, `deckDeviceBy`, `deckDevicePressBucket`                                                                                        | logs, the overlay chip, the press bucket                                                                     |
| `DECK_DEVICE_TIMING`, `DECK_DEVICE_IP_LIMITS`, `DECK_DEVICE_LIMITS`, `DECK_DEVICE_BODY_MAX`                                                       | cadence and limits                                                                                           |
| `deckDeviceSeenKey`, `deckDeviceInfoKey`, `deckDeviceInfoSchema`, `readDeckDeviceInfo`, `DECK_DEVICE_SEEN_TTL_SECONDS`                            | Redis                                                                                                        |
| `deckDevice{Hello,Deck,Status,Press}{Request,Response}Schema`, `deckDeviceErrorSchema`                                                            | the wire format                                                                                              |
| `DECK_DEVICE_DRIVERS`, `DECK_DEVICE_FIRMWARE_VERSION`, `DECK_DEVICE_FIRMWARE_DIR`, `DECK_DEVICE_FIRMWARE_MANIFEST`, `DECK_DEVICE_AP_PREFIX`       | firmware and installer                                                                                       |
| `DECK_SWATCHES`, `deckButtonColors`                                                                                                               | moved here from `deck-form.ts` (which re-exports them), so the web deck and the device share one colour rule |

## 12. How the server side is built (apps/web)

- **Endpoints:** one route, `app/api/deck-device/[key]/[endpoint]/route.ts`,
  so any endpoint name other than the four is the same empty 404. The logic
  is `handleDeckDeviceRequest` in `lib/frog-deck-device.ts` (deps injected,
  tested in `lib/frog-deck-device.test.ts`), in the order of section 3.
  - A 429's `Retry-After` is the seconds left in the shortest window of the
    limit that was hit (at least 1).
  - A thrown error (database or Redis down) is a `503` with
    `Retry-After: 10`; the log names the channel only, never the key.
  - The middleware passes `/api/deck-device/` straight through
    (`DECK_DEVICE_API_PREFIX`): no rewrites, no `x-pathname`.
- **Limits:** `deckDeviceIpAllowed` and `deckDeviceEndpointAllowed` in
  `lib/viewer-rate-limit.ts`; `deckPressAllowed` takes the bucket
  (`'dashboard' | 'mod' | 'device:<id>'`, `deckPressBucket(who)`).
- **Press core:** `DeckPresser` has `{kind:'device', deviceId, name,
deviceKind}` (`lib/frog-deck-press.ts`). Logs, audit and notes as in 5.4.
  The Logs page shows `device:<name>` as "<name> (Frog Deck device)".
- **Devices stay on the server, on every path:**
  - `applyModuleConfig` (TWITCH_CHAT) drops the devices it's given and puts
    the stored list back, unless called with `{deckDevices:'write'}` (the
    device actions only, through `applyTwitchChatConfig`). So the deck
    editor, the generic module save, an imported backup and the TTS reward
    sync can never bring back a removed device or an old nonce.
    `saveTwitchSections` also runs `deckKeepDevices`.
  - Its audit entry goes through `withoutDeckDeviceNonces`, and so does the
    config export (a backup holds no nonces and still imports).
  - `loadTwitchPage`, `loadPublicChannel` (every viewer and mods' page) and
    the public leaderboard hand out the config with `devices: []`
    (`withoutDeckDevices`, `lib/deck-device-config.ts`).
- **Dashboard:** the Devices card (`components/twitch/deck/deck-devices.tsx`)
  gets rows with the link masked (`lib/frog-deck-device-admin.ts`), never a
  nonce. Its actions (`lib/frog-deck-device-actions.ts`, Manage Server and
  the mutation limit) return the full link after Add and New link, and on
  **Show link** (asked for again, e.g. to set a device up once more). The
  dialog keeps the link hidden until "Show"; Copy works either way.
- **Installer:** `/dashboard/twitch/deck/device`
  (`components/twitch/deck/deck-device-installer.tsx`) loads `esp-web-tools`
  in the browser only, after checking https, Web Serial and that
  `manifest.json` is there (a friendly note otherwise). Dev preview:
  `/dev-preview/frog-deck?installer=1`.
- **Sentry:** `lib/sentry-scrub.ts` hides device keys (`<guild>-<id>-<token>`)
  and anything after `/api/deck-device/` in URLs, headers and messages.
- **Deploy the bot and the web together.** The bot re-reads and rewrites the
  whole Twitch config for chat edits (`updateTwitchConfig`, e.g. `!addcmd`).
  A bot built before `deck.devices` existed parses with the old schema, which
  drops the unknown key: one chat edit would silently remove every device
  (their links stop working and the Devices card goes empty). A bot built from
  the same `packages/shared` keeps them, so ship both from the same commit
  (and restart the bot before anyone links a device).
- **Link origin:** device links use the middleware's canonical origin,
  `DASHBOARD_URL` else `AUTH_URL` (else the request's own host when neither is
  set; `deckDeviceOrigin`), not `AUTH_URL` first
  like the overlay links. The device follows no redirects, so its link must be
  on the host the middleware redirects `www.` to, never a `www.` or old
  overlay host (a 308 or 404 on every call).
