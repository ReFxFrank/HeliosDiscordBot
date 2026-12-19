#pragma once

// The firmware version, defined once. It is sent in hello and becomes the
// ESP Web Tools manifest's `version` and the image name
// (frog-deck-<version>.bin); build.mjs reads it from this line.
#define FW_VERSION "1.1.1"
