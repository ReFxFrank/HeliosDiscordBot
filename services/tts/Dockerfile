# Piper text-to-speech engine for Twitch TTS (see README.md in this folder).
#
# Runs the unmodified piper-tts HTTP server with a few English voices baked in.
# Only the bot talks to it, over the compose network (http://tts:5000). Never
# publish its port: it has no auth, and it exposes /download, /all-voices and the
# last spoken text on /info.

FROM python:3.12-slim

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# piper-tts 1.5+ is required by the retrained voices below. The `http` extra
# pulls in Flask for piper.http_server. No apt packages are needed: espeak-ng
# and its data ship inside the wheel.
RUN pip install "piper-tts[http]==1.8.0"

# Voices come from a pinned revision of huggingface.co/rhasspy/piper-voices so a
# rebuild never picks up a retrained model silently. Bump it deliberately and
# re-read every MODEL_CARD (README.md, "Changing voices").
ARG VOICES_REV=0ca208afc2a2ee102b1e961e72e0a7e4907be3d0
# Commercially cleared voices only. Keep this list in sync with
# TWITCH_TTS_VOICES in packages/shared/src/config/twitchChat.ts.
ARG VOICES="en_US-joe-medium en_US-kristin-medium en_US-norman-medium en_GB-cori-medium"

# A voice id <lang>-<name>-<quality> lives at <family>/<lang>/<name>/<quality>/,
# e.g. en_US-joe-medium -> en/en_US/joe/medium/en_US-joe-medium.onnx and
# en_GB-cori-medium -> en/en_GB/cori/medium/. Each voice keeps its MODEL_CARD
# (the licence) next to it as <id>.MODEL_CARD. The build fails if any file is
# missing or empty, or if a card says the voice was finetuned from lessac
# (research-only data).
RUN set -eu; \
    mkdir -p /voices; \
    for v in $VOICES; do \
      lang="${v%%-*}"; rest="${v#*-}"; name="${rest%-*}"; quality="${rest##*-}"; family="${lang%%_*}"; \
      base="https://huggingface.co/rhasspy/piper-voices/resolve/${VOICES_REV}/${family}/${lang}/${name}/${quality}"; \
      for pair in "${v}.onnx:${v}.onnx" "${v}.onnx.json:${v}.onnx.json" "MODEL_CARD:${v}.MODEL_CARD"; do \
        src="${pair%%:*}"; dst="/voices/${pair#*:}"; \
        echo "Fetching ${base}/${src}"; \
        python -c "import shutil,sys,urllib.request; r=urllib.request.urlopen(sys.argv[1], timeout=120); f=open(sys.argv[2], 'wb'); shutil.copyfileobj(r, f); f.close()" "${base}/${src}" "${dst}"; \
        test -s "${dst}"; \
      done; \
      if grep -qi 'lessac' "/voices/${v}.MODEL_CARD"; then echo "${v} is lessac-derived; not cleared for commercial use" >&2; exit 1; fi; \
    done; \
    chown -R root:root /voices; \
    chmod -R u=rwX,go=rX /voices; \
    ls -l /voices

# Unprivileged runtime user. /voices stays root-owned and read-only to it, so
# the always-on POST /download route cannot write anything.
RUN groupadd --system --gid 10001 piper \
 && useradd --system --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin piper
USER 10001:10001
WORKDIR /voices

EXPOSE 5000

# Python as PID 1 ignores SIGTERM; SIGINT stops Flask cleanly.
STOPSIGNAL SIGINT

# The image has no curl. GET /voices is cheap and proves the server answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["python", "-c", "import sys,urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:5000/voices', timeout=4).status == 200 else 1)"]

CMD ["python", "-m", "piper.http_server", "-m", "en_US-joe-medium", "--data-dir", "/voices", "--host", "0.0.0.0", "--port", "5000"]
