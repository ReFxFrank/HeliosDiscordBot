# The Frog Deck firmware's build image: PlatformIO (ESP32 build and the
# native unit tests), g++ for those tests and esptool (merge_bin) for the
# web installer image. build.mjs builds it once and reuses it;
# PlatformIO's own packages are cached in the `frogdeck-platformio` volume.
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ make git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir platformio==6.1.19 esptool==5.1.0

WORKDIR /work
