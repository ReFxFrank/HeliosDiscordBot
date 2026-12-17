# Frog Deck firmware

The Frog Deck on a desk: an ESP32-2432S028R "Cheap Yellow Display" (CYD) that
shows the channel's Frog Deck (the same buttons, colours, icons and labels as
the dashboard) and presses them.

It only ever talks to our server, exactly like the website does. A press goes
device → `POST /api/deck-device/<key>/press` → `runDeckPress()` → a Bonk overlay
event → the overlay in her streaming app (Streamlabs Desktop or OBS, plus VTube
Studio) does it. Go Live / End Stream need a second tap, and the rate limits
and logs are the website's.

- The brief is [docs/plans/FROG-DECK-DEVICE.md](../../docs/plans/FROG-DECK-DEVICE.md).
- The wire contract is [docs/plans/FROG-DECK-DEVICE-API.md](../../docs/plans/FROG-DECK-DEVICE-API.md).
- The shared types are `packages/shared/src/twitchDeckDevice.ts`.

There are two kinds of device, both made on the dashboard (Frog Deck page,
Devices card, "Add a device"):

| kind          | shows                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Streamer deck | every button, like the dashboard deck                                                                                           |
| Mods' deck    | only buttons marked "Mods can press", and only while "Let mods use the deck" is on; otherwise "The mods' deck is switched off." |

The 2-pack is one of each. The device's link is its permission. "New link" or
Remove on the dashboard stops an old link at once.

## Installing (no tools needed)

Use the dashboard's installer page, **Frog Deck → Devices → Set up a Frog Deck
device** (`/dashboard/twitch/deck/device`). It needs Chrome or Edge on a
computer, because it uses Web Serial.

1. Plug the board into the computer with a **data** USB cable. A charge-only
   cable won't show a serial port. The 2-USB boards have micro-USB and USB-C on
   the same signals: use one, not both.
2. Click **Install**, pick the serial port and let it erase.
3. The screen asks you to tap four corner arrows (touch calibration). A
   fingernail or stylus works best.
4. On a phone, join the Wi-Fi **FrogDeck-XXXX** with the password on the
   screen, or scan the QR code. The setup page opens by itself. If it doesn't,
   go to `http://192.168.4.1`.
5. Pick the home Wi-Fi (2.4 GHz), type its password and paste the **device
   link** from the Devices card (Copy). Keep the screen type on **ST7789**
   unless the colours look wrong, then Save.
6. Power it from a 5 V USB wall charger.

Installing again erases everything on the board: Wi-Fi, link and calibration.
The merged image is written from offset 0 and its gaps are 0xFF, so the NVS
area is overwritten too. Set the device up again afterwards.

## Using it

- **Status bar.** From the left:
  - four dots: Wi-Fi, server, OBS / Streamlabs, VTube Studio. Green is good,
    amber means trying, red means a problem, beige means unknown. A mods'
    device shows amber app and VTube dots ("Switched off") while the mods' deck
    is off.
  - **LIVE** while she's streaming.
  - the device's name.
  - **Mods' deck** on a mods' device.
  - page arrows when there's more than one page.
  - the gear.
- **Buttons:**
  - Up to 4 across and 3 down, so 12 per page (9 when the deck has 3 columns).
    Swipe or use the arrows to change page.
  - Lit states are like the web deck:
    - "On air" (green ring) on the active scene
    - "Muted" (red ring)
    - "Live" (red ring) on End Stream
    - "Shown" / "Playing" (green)
    - "Hidden", "Paused", "Offline", "On" as a badge only
- **Go Live / End Stream:** the first tap arms the button (pink, pulsing red
  ring, "Tap again"). A second tap within 3 s sends it. Anything else, or 3 s
  passing, disarms it.
- **Answers:** a toast shows the server's answer:
  - green when it went through
  - amber when it went out but something needs a look (e.g. the overlay is
    closed)
  - red when it was refused
  - a second toast with the app's own answer ("Switched to Just Chatting.")
    when it arrives
- **Dimming:** the screen dims after 10 minutes without a touch. The first
  touch only wakes it.
- **Settings:** hold the **gear** for 5 seconds. Settings shows:
  - name, channel, Wi-Fi, the link (masked, only its host and last 4
    characters)
  - an R G B colour check
  - Screen type, Swap red/blue, Flip screen, Recalibrate touch, Set up Wi-Fi &
    link, Back
- **Setup again:** use "Set up Wi-Fi & link" in Settings, or press and hold
  **BOOT** while the frog splash shows (the first ~2 s after power-on).
  - Don't hold BOOT while plugging in: the ESP32 then starts its flashing mode
    instead of the firmware.
  - Cancel on the setup screen restarts with the saved settings.
  - When something was already saved, setup closes itself (and restarts with
    the saved settings) after 15 minutes with no activity.
- **Redo the touch calibration** without Settings (when taps miss the gear):
  hold a finger on the screen while the frog splash shows, or tick "Redo the
  touch setup" on the setup page. The finger is read raw, so it works however
  wrong the old calibration is.
- **Toasts** (the answer to a press) sit over the bottom of the grid, or over
  its top while an armed button is in the bottom row. A tap on a toast only
  closes it; it never presses the button under it.

## Troubleshooting

| what you see                                                | do this                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours wrong (blue skin, inverted, washed out)             | Settings → **Screen** cycles ST7789 → ILI9341 → ST7789 alt (restarts each time). The R G B swatches should look red, green and blue. If red and blue are swapped, use **Swap red/blue**. The setup page has the same choice.                                                                 |
| Touch is off (taps land on the wrong button)                | Settings → **Recalibrate touch**, and tap the arrows exactly. If you can't reach Settings: unplug it, plug it back in and hold a finger on the screen while the frog splash shows (about 2 s) to redo the corner taps. Or open setup (BOOT on the splash) and tick **Redo the touch setup**. |
| Upside down for the case                                    | Settings → **Flip screen** (or "Flip the screen 180°" on the setup page).                                                                                                                                                                                                                    |
| Restarts by itself, flickers, or Wi-Fi drops when it starts | Brownout: use a 5 V wall charger (1 A or more) and a short, good cable, not a PC port or a hub.                                                                                                                                                                                              |
| "Can't join …: wrong Wi-Fi password?"                       | Hold the gear 5 s → Set up Wi-Fi & link. Only 2.4 GHz networks work.                                                                                                                                                                                                                         |
| "This deck's link doesn't work any more."                   | The device was removed or got a new link on the dashboard. Copy the new link from the Devices card, then hold the gear 5 s → Set up Wi-Fi & link.                                                                                                                                            |
| "The mods' deck is switched off."                           | The streamer has "Let mods use the deck" off on the Frog Deck page.                                                                                                                                                                                                                          |
| Server dot red / amber                                      | Our server or the internet is unreachable. It retries with backoff (2 s → 60 s) by itself.                                                                                                                                                                                                   |
| App dot red, presses say "nothing will happen"              | The Bonk overlay isn't open in Streamlabs / OBS on her PC.                                                                                                                                                                                                                                   |
| No serial port in the installer                             | Use a data cable. Some boards need the CH340 or CP2102 USB driver on Windows.                                                                                                                                                                                                                |

The serial console (115200 baud) logs what it does: endpoints and HTTP codes,
never the link or key.

## How it works

```
src/main.cpp      UI loop (core 1): screens, touch, Wi-Fi, dimming, settings
src/net.cpp       network task (core 0): hello / deck / status / press, backoff
src/portal.cpp    setup: WPA2 access point + captive DNS + the setup page
src/board.cpp     the CYD's display, touch and backlight (LovyanGFX)
src/store.cpp     NVS settings
lib/frogdeck_core pure logic, no Arduino: wire format (ArduinoJson), links,
                  layout and paging, text wrap, backoff, arm/confirm, timing
lib/frogdeck_ui   drawing every screen with LovyanGFX (device and simulator)
lib/frogdeck_icons the deck's lucide icons as alpha masks (generated)
src/sim/          the host UI simulator (screenshots)
test/test_core/   host unit tests for lib/frogdeck_core
tools/            gen-icons.mjs, png.mjs, container-build.sh
docker/           the build image (PlatformIO, g++, esptool)
```

- **Network.**
  - HTTPS only, checked against Arduino-ESP32's built-in Mozilla CA bundle
    (`NetworkClientSecure::useBuiltinCACertBundle()`).
  - One kept-alive TLS connection; redirects are never followed.
  - `User-Agent: FrogDeck/<version>`.
  - Timeouts: connect 5 s, response 8 s, press 12 s.
- **Polling:**
  - hello at start-up, and every 60 s after a 404
  - deck after hello, every 30 s, and at once when a status `rev` differs
  - status every 2 s, or every 10 s while dimmed, plus right after a press and
    on wake
  - The press ids a device waits on go in status `ids` for up to 8 s.
- **Responses:**
  - 400: logged, not retried
  - 404: "link doesn't work" screen
  - 429: waits `Retry-After`
  - 5xx, timeout or TLS failure: backoff 2 → 4 → 8 … 60 s
  - Wi-Fi loss: the deck stays drawn, greyed out, and it reconnects with
    backoff.
- **Text.** The server sends printable ASCII. The firmware keeps it that way:
  emoji buttons show their label alone.
- **Settings in NVS** (namespace `frogdeck`):
  - `ssid`, `pass`, `link`
  - `driver` (`st7789` / `ili9341` / `st7789n`)
  - `flip`, `bgr` (swap red/blue), `cal` (8 × uint16 touch calibration)
- **Arduino logging** stays at level 0 (none): its HTTP and TLS debug logs
  would print the link.

### Pin map (ESP32-2432S028R)

Pins from [witnessmenow/ESP32-Cheap-Yellow-Display](https://github.com/witnessmenow/ESP32-Cheap-Yellow-Display):

| part            | bus         | pins                                                             |
| --------------- | ----------- | ---------------------------------------------------------------- |
| TFT (240 × 320) | HSPI (SPI2) | MOSI 13, MISO 12, SCK 14, CS 15, DC 2, RST –, backlight 21 (PWM) |
| Touch XPT2046   | VSPI (SPI3) | CLK 25, MOSI 32, MISO 39, CS 33, IRQ 36                          |
| BOOT button     | –           | GPIO 0                                                           |

### Screen types

| setting          | NVS       | hello says | what it does                                                                                 |
| ---------------- | --------- | ---------- | -------------------------------------------------------------------------------------------- |
| ST7789 (default) | `st7789`  | `st7789`   | The 2-USB "CYD2USB" recipe: LovyanGFX's ILI9341 init, colours inverted, then GAMMASET 2 → 1. |
| ILI9341          | `ili9341` | `ili9341`  | The original CYD: ILI9341, not inverted.                                                     |
| ST7789 alt       | `st7789n` | `st7789`   | LovyanGFX's own ST7789 init, inverted. A fallback if the recipe doesn't suit a panel.        |

The listing picked for her (Amazon B0GX5X7BH6) says ST7789, which points to
the CYD2USB, so ST7789 is the default.

## Building

Node and Docker Desktop are all it needs (there's no Python on the dev PC).

```sh
node firmware/frog-deck/build.mjs          # icons + firmware → apps/web/public/firmware/frog-deck/
node firmware/frog-deck/build.mjs --test   # host unit tests (PlatformIO native + Unity)
node firmware/frog-deck/build.mjs --sim    # UI screenshots → firmware/frog-deck/.out/sim/*.png
node firmware/frog-deck/build.mjs --all    # tests, screenshots, then the firmware
sh firmware/frog-deck/build.sh             # the same as the first line
```

What it does:

1. `tools/gen-icons.mjs` rasterises the deck's icons into
   `lib/frogdeck_icons/src/fd_icons.cpp`. It takes them from lucide-react's
   own icon nodes in `apps/web`'s node_modules (run `pnpm install` first), at
   24 and 30 px, with stroke 2.4 like the web deck, plus a few UI icons. It
   fails if `TWITCH_DECK_ICONS` in `packages/shared/src/twitchDeck.ts` has a
   key with no lucide icon.
2. It builds the Docker image `frogdeck-pio:<hash of docker/Dockerfile>`
   (python:3.12-slim + PlatformIO 6.1.19 + esptool 5.1.0 + g++).
3. `tools/container-build.sh` runs inside it.
   - Sources are copied into the named volume `frogdeck-build`, and
     PlatformIO's packages are cached in `frogdeck-platformio`.
   - It runs `pio run -e cyd` (espressif32 9.0.0, which is Arduino-ESP32 4.0
     on ESP-IDF 6.1; LovyanGFX 1.3.1; ArduinoJson 7.4.3).
   - Then `esptool merge-bin` writes one image for offset 0:
     - bootloader at 0x1000
     - partitions at 0x8000
     - boot_app0 at 0xe000
     - the app at 0x10000
     - DIO, 40 MHz, 4 MB
4. It copies `frog-deck-<version>.bin` to
   `apps/web/public/firmware/frog-deck/`, deletes older images there, and
   writes the ESP Web Tools `manifest.json` (`chipFamily: "ESP32"`, offset 0).

Release checklist:

- **Version:** `FW_VERSION` in `lib/frogdeck_core/src/fd_version.h`. It's sent
  in hello, and becomes the manifest's version and the image name. Bump it
  for every release.
- **Partitions:** `min_spiffs.csv` (two 1.9 MB app slots), so OTA can be added
  later without a new layout.
- **OTA:** not in 1.0.0. Reinstall from the dashboard.
- **Dev builds:** `-DFD_ALLOW_HTTP=1` in `platformio.ini` lets a link use
  plain `http://` (for a fake server on the LAN). Release builds refuse it.

## What has and hasn't been checked

Checked without hardware:

- the firmware compiles with no errors
- the host unit tests pass
- the simulator renders every screen with the real drawing code
- the merged image's layout was inspected (magic bytes, partition table, the
  NVS gap is 0xFF)

Not checked until the boards arrive:

- **Screen:** both drivers, the ST7789 invert and gamma recipe, red/blue order
  and rotation direction
- **Pins:** the touch and backlight pins on this exact board
- **Touch:** the calibration flow
- **Network:** TLS through Cloudflare with the built-in CA bundle, keep-alive
  reuse, the captive portal on iOS and Android, and Wi-Fi reconnects
- **Install:** ESP Web Tools flashing the merged image, and the claim that
  reinstalling wipes NVS
- **Memory and power:** heap headroom with TLS and the sprites, and brownouts
  on PC ports
