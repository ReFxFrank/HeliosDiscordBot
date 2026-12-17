#!/bin/sh
# Rebuilds the Frog Deck firmware in Docker; see build.mjs for the options
# (--test, --sim, --all). Needs node and Docker.
set -eu
exec node "$(dirname "$0")/build.mjs" "$@"
