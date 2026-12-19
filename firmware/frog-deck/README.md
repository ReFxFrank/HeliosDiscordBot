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
2. Click **Install**, pick the serial port and let it erase. If it says "Failed
   to initialize", start again and hold **BOOT** while clicking the last Install,
   until it is erasing. Some boards (the first one we got, for example) reset over
   USB but cannot enter flashing mode by themselves.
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
  - The button under your finger darkens. It's sent when you let go; slide off
    it first and nothing is sent.
  - Turning the page never presses a button: a tap just under an arrow still
    counts as the arrow, and buttons ignore touches for about half a second
    after a swipe or a page turn.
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
- **Updates:** Settings has an update button. When a newer version is on the
  site it says "Update to x.y.z": tap it twice. The deck downloads it over
  Wi-Fi, restarts, and keeps its Wi-Fi, link and calibration. It never updates by
  itself, and not while she's live. See "Wireless updates" below.
- **Settings:** tap the **gear**. Settings shows:
  - name, channel, Wi-Fi, the link (masked, only its host and last 4
    characters)
  - an R G B colour check
  - Screen type, Swap red/blue, Flip screen, Recalibrate touch, Set up Wi-Fi &
    link, Back

  Screen type, Swap and Flip need a second tap. After a new screen type the deck
  asks "Does this look right?" and goes back by itself after 20 s unless "Yes,
  keep it" is tapped, because a wrong one makes the screen unreadable.

- **Screen unreadable** (mirrored, cut off, wrong colours): with the deck running,
  hold **BOOT** on the board for 3 seconds. It restarts with the default screen
  type and no red/blue swap. Everything else stays.
- **Setup again:** use "Set up Wi-Fi & link" in Settings (or on the screen that
  says the link, or the Wi-Fi, is wrong), or press and hold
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
| "Can't join …: wrong Wi-Fi password?"                       | It was turned away 4 times in a row. Tap **Set up Wi-Fi & link** on that screen. Only 2.4 GHz networks work.                                                                                                                                                                                 |
| "This deck's link doesn't work."                            | The device was removed or got a new link on the dashboard, or the link was copied from somewhere else. Copy it again from the Devices card, then tap **Set up Wi-Fi & link** on that screen.                                                                                                 |
| "x.y.z didn't work, so it went back to …"                   | The new version crashed, lost power, or didn't reach the server within 10 minutes of its first start. The old one is running again: try the update once more.                                                                                                                                |
| "The mods' deck is switched off."                           | The streamer has "Let mods use the deck" off on the Frog Deck page.                                                                                                                                                                                                                          |
| Server dot red / amber                                      | Our server or the internet is unreachable. It retries with backoff (2 s → 60 s) by itself.                                                                                                                                                                                                   |
| App dot red, presses say "nothing will happen"              | The Bonk overlay isn't open in Streamlabs / OBS on her PC.                                                                                                                                                                                                                                   |
| Installer says "Failed to initialize"                       | The board did not enter its flashing mode. Hold BOOT while clicking the last Install, and let go once it is erasing.                                                                                                                                                                         |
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
  - Timeouts: connect 5 s, TLS handshake 30 s, response 8 s, press 12 s.
  - A handshake is several seconds of solid maths on this chip. Core 0's task
    watchdog is raised to 45 s for it: with the default 5 s, 1.0.1 restarted in
    a loop as soon as it joined the Wi-Fi.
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
    backoff. The first few tries come 1.5 s apart: the first one after a restart
    is often turned away while the router still remembers the old connection.
- **Text.** The server sends printable ASCII. The firmware keeps it that way:
  emoji buttons show their label alone.
- **Settings in NVS** (namespace `frogdeck`):
  - `ssid`, `pass`, `link`
  - `driver` (`st7789` / `ili9341` / `st7789n`)
  - `flip`, `bgr` (swap red/blue), `cal` (8 × uint16 touch calibration)
  - `updating`: the version an update switched to, until the deck has said how
    it went
- **Arduino logging** stays at level 0 (none): its HTTP and TLS debug logs
  would print the link.

### Wireless updates

- **What it reads:** `<link's origin>/firmware/frog-deck/ota.json` (version, file
  name, size, SHA-256), about 20 s after start-up, every 6 hours, and when the
  button is tapped. Only a higher version is offered.
- **Installing:** the app image goes into the spare app slot. The running version
  isn't touched. The switch happens only after the size, the SHA-256 and the
  image's own checksum are right.
- **Going back:** the new version has to get an answer from the server to be kept.
  If it crashes, restarts or loses power first, the bootloader starts the old
  version. After 10 minutes without an answer it goes back by itself. It can't
  notice a version that reaches the server but, say, draws the screen wrong.
- **Trust:** the same as the rest: HTTPS to the site in the device link, checked
  against the CA bundle. The files aren't signed, so whoever controls the site
  controls the firmware.
- **First time:** a board needs 1.1.0 or later, installed over USB (with BOOT held
  on boards that need it). Later updates need no cable.
- **USB after a wireless update:** use the full installer. Writing only the app at
  0x10000 may land in the slot that isn't in use.

### Pin map (ESP32-2432S028R)

Pins from [witnessmenow/ESP32-Cheap-Yellow-Display](https://github.com/witnessmenow/ESP32-Cheap-Yellow-Display):

| part            | bus         | pins                                                             |
| --------------- | ----------- | ---------------------------------------------------------------- |
| TFT (240 × 320) | HSPI (SPI2) | MOSI 13, MISO 12, SCK 14, CS 15, DC 2, RST –, backlight 21 (PWM) |
| Touch XPT2046   | VSPI (SPI3) | CLK 25, MOSI 32, MISO 39, CS 33, IRQ 36                          |
| BOOT button     | –           | GPIO 0                                                           |

### Screen types

| setting          | NVS       | hello says | what it does                                                         |
| ---------------- | --------- | ---------- | -------------------------------------------------------------------- |
| ST7789 (default) | `st7789`  | `st7789`   | LovyanGFX's ST7789 init, not inverted. What the 2-USB CYD2USB needs. |
| ILI9341          | `ili9341` | `ili9341`  | The original CYD: ILI9341, not inverted.                             |
| ST7789 alt       | `st7789n` | `st7789`   | The same init with colours inverted, for IPS panels.                 |

The listing picked for her (Amazon B0GX5X7BH6) says ST7789, which points to
the CYD2USB, so ST7789 is the default.

Don't use LovyanGFX's ILI9341 init on these boards (1.0.0 did). Its
`0xC0 = 0x23` is a power setting on an ILI9341, but LCMCTRL on an ST7789: it
swaps the axes and reverses the gate scan, so the picture is mirrored, turned
90° and cut off, with noise in the last third of the screen.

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
   For wireless updates it also writes `frog-deck-<version>.app.bin` (the app
   alone) and `ota.json`. `apps/web/lib/frog-deck-firmware.test.ts` checks that
   the published files agree.

Release checklist:

- **Version:** `FW_VERSION` in `lib/frogdeck_core/src/fd_version.h`. It's sent
  in hello, and becomes the manifest's version and the image name. Bump it
  for every release.
- **Partitions:** `min_spiffs.csv` (two 1.9 MB app slots), so OTA can be added
  later without a new layout.
- **OTA:** once the site is deployed, every deck on 1.1.0 or later offers the
  new version. Never publish two different builds under one version: the files
  may be cached.
- **Dev builds:** `-DFD_ALLOW_HTTP=1` in `platformio.ini` lets a link use
  plain `http://` (for a fake server on the LAN). Release builds refuse it.

## What has and hasn't been checked

Checked without hardware:

- the firmware compiles with no errors
- the host unit tests pass
- the simulator renders every screen with the real drawing code
- the merged image's layout was inspected (magic bytes, partition table, the
  NVS gap is 0xFF)

Checked on the first board (CH340, 2026-12-18):

- ESP Web Tools flashes the merged image (with BOOT held), and the firmware starts
- 1.0.0 drew a mirrored, cut-off picture on it; with the 1.0.1 ST7789 setup the
  touch setup screen looks right (backlight included)
- the corner taps, the setup page and joining the home Wi-Fi
- TLS through Cloudflare with the built-in CA bundle: a new connection takes
  about 6 s
- 1.1.0: a USB update of the app alone, and a real device link loads the deck's
  buttons; the first Wi-Fi try after a restart was refused (reason 202) with the
  right password, and it joined about 4 s later
- keep-alive: one connection carried over a minute of polling
- wireless updates 1.1.0 → 1.1.1 → 1.1.2: under 20 s each, restarted, reached the
  server and were kept
- 1.1.4: BOOT held for 3 s brings back a wrongly set screen type

Not checked on a board yet:

- **Screen:** the ILI9341 driver, the red/blue order (the R G B swatches in
  Settings) and Flip screen
- **Pins:** the touch pins on this exact board
- **Touch:** the calibration flow
- **Wireless updates:** going back after a bad version
- **Network:** the captive portal on iOS and Android, and Wi-Fi reconnects
- **Install:** the claim that reinstalling wipes NVS
- **Memory and power:** heap headroom with TLS and the sprites, and brownouts
  on PC ports
