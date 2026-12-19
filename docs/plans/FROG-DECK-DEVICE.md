# Frog Deck device: a physical touchscreen deck

Status: built (uncommitted as of 2026-12-17). This was the original brief. Where it
differs, [FROG-DECK-DEVICE-API.md](FROG-DECK-DEVICE-API.md) and
[firmware/frog-deck/README.md](../../firmware/frog-deck/README.md) are the source of
truth.

## Goal

A small Wi‑Fi touchscreen on thesleepyfroggo's desk that shows her real Frog Deck
(the same buttons, colours, icons and labels she sets up on the dashboard) and
presses them. It goes through exactly the same path as the website, so it works
the same with Streamlabs Desktop or OBS. The usual rules all apply:

- the End Stream / Go Live second tap
- rate limits
- the overlay doing the work on her PC
- the logs

It should cost about $15–25 per device and need no coding tools to set up.

## Hardware

- **Board:** "Cheap Yellow Display" ESP32-2432S028R.
  - ESP32 (Wi‑Fi), 2.8" 240×320 TFT, resistive touch (XPT2046), USB.
  - Listings ship with either an **ILI9341 or an ST7789** display driver, and with
    micro‑USB or USB‑C. The firmware handles both drivers in one build; the screen
    type is chosen in setup or later in Settings.
  - The board picked for her (Amazon B0GX5X7BH6, 2‑pack) lists **ST7789**. That
    points to the two‑USB "CYD2USB" version (micro‑USB and USB‑C on the same
    signals, so use one at a time). It works with the ILI9341 settings once
    colours are inverted and gamma is fixed. Default the firmware to this
    variant.
  - Fully assembled: display, touch, ESP32 and USB are already on the board, so
    no soldering is needed.
- **Power:** a 5 V USB wall charger. Sellers warn that some boards brown out on a
  weak PC port.
- **Case:** an acrylic or printed case (some listings include one), and a small
  stand or a 3D‑printed tilt case.
- **Optional:** a capacitive‑touch CYD variant later, which feels better than
  resistive.

## How it fits the system

The device is a third kind of "presser" next to the dashboard (Discord) and mods
(Twitch). It never talks to OBS, Streamlabs or VTube Studio itself. It only calls
our server, exactly like a browser does.

```
device ──HTTPS──▶ thesleepyfroggo.com /api/deck-device/<key>  ──▶ runDeckPress()
                                                                 ──▶ Bonk overlay event
                                                                 ──▶ OBS / Streamlabs / VTS on her PC
```

### Device links (server)

- **Dashboard card:** a "Devices" card on the Frog Deck page
  (/dashboard/twitch/deck).
  - "Add a device" creates a named device, e.g. "Desk deck".
  - It gets a secret link key in the same style as overlay links: guild id, device
    id and an HMAC token. Each device has its own nonce, signed with its own
    `'deck-device:'` message and the same secret as the overlay links, so one
    device can be removed or given a new link without resetting the others.
  - The card lists the devices with "last seen", plus Rename, New link, Show link and Remove.
- **Permissions:** a device is either a Streamer deck (every button, like the
  dashboard deck) or a Mods' deck (only buttons marked "Mods can press", and only
  while "Let mods use the deck" is on), for a device that sits somewhere other
  people can reach it.
- **Endpoints** (all POST, JSON, `no-store`, key in the path, never logged):
  - `deck` returns the saved deck: columns, and the buttons as id, label, icon,
    emoji, colour and whether each needs confirmation. Include a `rev` (hash) so
    the device only redraws on change.
  - `status` returns the live state, filtered to this deck's buttons
    (`deckLive(...)`): app (obs/streamlabs), connected, active scene, muted inputs,
    hidden sources, media, live, and VTube Studio connected. It also returns
    answers for press ids this device sent, the same way the mods' deck does.
  - `press {buttonId, confirm}` looks up the SAVED button by id (never an
    arbitrary action) and calls `runDeckPress` with a new presser kind
    `{kind:'device', deviceId, name}`.
    - It returns `{ok, message, pressId}`.
    - Rate limits: per device, plus the existing per‑guild bucket for its own
      kind.
    - Log every press in TwitchModLog (`kind 'deck'`, actor
      `device:<name>`). Write an audit entry for stream start/stop like the
      dashboard does.
  - `hello {fw, driver}` records last seen and the firmware version.
- **Failure behaviour:** when the deck is unreachable or the key is wrong, answer a
  plain 404, same as overlays.

### Firmware (device)

- **Stack:** Arduino + LovyanGFX (C++, PlatformIO). No LVGL.
  The rounded buttons are drawn by the firmware itself.
- **Setup screen (first boot, or opened again from Settings or with BOOT):**
  1. The device opens an access point "FrogDeck-XXXX" (password and a QR code on
     its screen); her phone joins it and a captive portal page takes the Wi‑Fi
     network, password and the device link, plus the screen type. That's easier
     than typing on 2.8".
  2. Touch calibration (four corner taps) happens on first boot, or when asked.
- **Main screen:**
  - A grid of her buttons, up to 4 columns × 3 rows. Paging when there are more
    buttons than fit, with swipe or arrow paging.
  - Colours from her deck; icons from a small bundled icon font mapped from our
    lucide names.
  - Labels as text; emoji as a fallback glyph.
  - Lit states match the deck: "On air" ring on the active scene, "Muted" on mute
    buttons, "Live" on End Stream.
  - A status bar: Wi‑Fi, server, OBS/Streamlabs and VTube Studio dots.
- **Presses:**
  - Visual press‑down feedback.
  - The arm‑then‑confirm second tap (3 s) for Go Live / End Stream, mirroring
    DeckPanel.
  - A short toast with the server's or app's answer.
- **Polling:**
  - `status` every 2 s while the screen is on.
  - `deck` every 30 s, or when status says the `rev` changed.
  - Dim after N minutes idle, wake on touch.
- **Network:**
  - HTTPS with certificate validation: bundle the root CA for the domain's
    certificate chain (Cloudflare), with an update path.
  - Reconnect with backoff.
  - Never print the key on screen in full.
- **Updates:** over Wi-Fi from Settings since 1.1.0 (two taps, keeps the
  settings, goes back by itself if the new version doesn't work). Before that:
  reinstall from the dashboard installer, which erases the board's settings.

### Web installer

- **Page:** a dashboard page "Set up a Frog Deck device" that uses **ESP Web
  Tools** (Chrome/Edge Web Serial) to flash the firmware over USB in one click.
  There is one build for every screen; the screen type is chosen in setup or
  Settings. The firmware files are static, under
  apps/web/public/firmware/frog-deck/, with a manifest.
- **Steps on the page:**
  1. Plug in the board.
  2. Install.
  3. Join "FrogDeck-XXXX" from your phone, or finish on the device.
  4. Paste the device link.

## Security notes

- The device key is a bearer secret with deck‑press rights, so treat it like the
  overlay links: revocable per device, never logged, never sent to Twitch. It is not
  shown on the card; "Show link" can reveal it again (Manage Server only).
- Presses only by saved button id. Go Live / End Stream keep the confirm flag,
  which, as on the website, is a guard against slips, not a security check.
- Rate limits per device plus the guild's bucket, and a per‑IP limit on the
  endpoints.

## Testing

- **Server:** key verification and revocation; the press gate (unknown button,
  mods‑only devices, confirm, rate limits); status filtering; logging.
- **Firmware:** a desktop/simulator build of the LovyanGFX UI against a fake server.
  Then on real hardware: both display drivers, resistive touch calibration,
  Wi‑Fi loss, server down, and a wrong key.
- **End to end with her setup:** a scene switch in Streamlabs, mute, an
  expression in VTube Studio, End Stream with the second tap, all from the
  device.

## Rough size

- **Server and dashboard card:** small; reuses the deck's press core and the
  overlay link keys.
- **Firmware:** the bulk of the work, mostly UI, setup and TLS.
- **Web installer page:** small with ESP Web Tools.
