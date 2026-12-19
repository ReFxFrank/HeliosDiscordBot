#!/bin/sh
# Runs inside the frogdeck-pio image (build.mjs starts it). The source is
# mounted read-only at /src and copied to /build/proj (a named volume, so
# incremental builds stay fast and the Windows folder never gets a .pio).
#
#   container-build.sh firmware <version>   build, merge, write to /out
#   container-build.sh test                 the native unit tests
#   container-build.sh sim                  render the UI screenshots to /out
set -eu

MODE="${1:-firmware}"

mkdir -p /build/proj
cd /build/proj
find . -mindepth 1 -maxdepth 1 ! -name .pio -exec rm -rf {} +
tar -C /src --exclude=./.pio --exclude=./node_modules -cf - . | tar -xf -

case "$MODE" in
  test)
    pio test -e native
    ;;
  sim)
    pio run -e sim
    mkdir -p /out
    .pio/build/sim/program /out
    ;;
  firmware)
    VERSION="${2:?version}"
    pio run -e cyd
    B=.pio/build/cyd
    BOOT_APP0=/root/.platformio/packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin
    for f in "$B/bootloader.bin" "$B/partitions.bin" "$B/firmware.bin" "$BOOT_APP0"; do
      [ -f "$f" ] || { echo "missing $f" >&2; exit 1; }
    done
    # One image for offset 0 (ESP Web Tools): the ESP32 bootloader at 0x1000,
    # the partition table at 0x8000, boot_app0 (otadata) at 0xe000 and the app
    # at 0x10000 (app0 in min_spiffs.csv). The gaps are 0xFF, so flashing it
    # also wipes the NVS area at 0x9000 (saved Wi-Fi, link and calibration).
    mkdir -p /out
    OUT="/out/frog-deck-$VERSION.bin"
    python -m esptool --chip esp32 merge-bin -o "$OUT" \
      --flash-mode dio --flash-freq 40m --flash-size 4MB \
      0x1000 "$B/bootloader.bin" \
      0x8000 "$B/partitions.bin" \
      0xe000 "$BOOT_APP0" \
      0x10000 "$B/firmware.bin"
    # The app alone, for wireless updates (it goes into the spare app slot).
    cp "$B/firmware.bin" "/out/frog-deck-$VERSION.app.bin"
    python -m esptool --chip esp32 image-info "$B/firmware.bin" >/out/app-info.txt 2>&1 || true
    ls -l "$B/firmware.bin" "$OUT"
    ;;
  *)
    echo "unknown mode $MODE" >&2
    exit 2
    ;;
esac
