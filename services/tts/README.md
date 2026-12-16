# Piper TTS engine

The voice engine behind **Twitch Text to Speech**. It is a small container that
runs the unmodified [Piper](https://github.com/OHF-Voice/piper1-gpl) HTTP server
(`piper-tts[http]==1.8.0` from PyPI) with four English voices baked in.

The bot is the only client. It sends `POST /synthesize` with
`{ text, voice, length_scale }`, gets WAV audio back, stores it in Redis, and
the OBS overlay plays it. The bot checks `GET /voices` every minute to show
"Voice engine online" on the dashboard.

## Running it

The service is behind the `tts` compose profile, so only the instance that uses
Twitch TTS runs it:

```sh
docker compose --profile apps --profile tts up -d --build
# or put COMPOSE_PROFILES=apps,tts in .env and drop the --profile flags
```

On the VPS, add the production overlay as usual
(`-f docker-compose.yml -f docker-compose.prod.yml`). The bot reaches the engine
at `http://tts:5000` (override with `TTS_URL` in `.env`). The bot does not
depend on the container: without it the bot starts normally, and TTS reports the
voice engine as offline.

Limits: `mem_limit: 2g`, `cpus: 2.0`. The server starts at about 120 MiB. Each
voice loads on first use and stays in memory, adding about 150 to 200 MB, so
all four voices take about 750 MiB after short messages and about 1.25 GiB after
long (500-character) ones. Under a tighter limit the container swaps hard (or,
on a host without swap, is OOM-killed) as soon as the third or fourth voice
loads; switching voices or trying each one from the dashboard test is enough.
Check `docker stats` after all four have spoken a long message. To save memory,
build with fewer voices (the Dockerfile `VOICES` arg and `TWITCH_TTS_VOICES`).

CPU: with one CPU a 500-character message takes 10 to 20 seconds to synthesize
(about 1 second unlimited). The bot waits 15 seconds plus 60 ms per character
(at most 45 seconds) before giving up and refunding, so keep at least two CPUs
if streamers raise the maximum length or slow the speed down.

### Security

- **No published port.** The server has no auth, `POST /download` cannot be
  turned off, `/all-voices` makes outbound requests, and `/info` returns the
  last spoken text. Keep it on the compose network only. If you ever need to
  reach it from the host, bind `127.0.0.1:5000:5000`, never `5000:5000`.
- It runs as uid 10001. `/voices` is owned by root and read-only to that user,
  so `/download` fails instead of writing files.
- The bot cleans text before sending it (URLs, emoji, `[[ ]]` phoneme blocks,
  long tokens, blocked words), allowlists the voice and clamps `length_scale`.
  Piper itself has no length limit, so never point anything else at it.

## Voices and credits

All four are cleared for commercial use
([COMMERCIAL_USE.md](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)).
Each voice's `MODEL_CARD` is kept next to it in the image as
`/voices/<id>.MODEL_CARD`.

| Voice id                     | Dashboard label      | Dataset licence          |
| ---------------------------- | -------------------- | ------------------------ |
| `en_US-joe-medium` (default) | Joe (US, male)       | CC0                      |
| `en_US-kristin-medium`       | Kristin (US, female) | Public domain (LibriVox) |
| `en_US-norman-medium`        | Norman (US, male)    | Public domain (LibriVox) |
| `en_GB-cori-medium`          | Cori (UK, female)    | CC BY 4.0                |

**Required credit for Cori:** the Cori voice is trained on the _Hi-Fi
Multi-Speaker English TTS Dataset_ (NVIDIA Corporation; Bakhturina, Lavrukhin,
Ginsburg and Zhang, Interspeech 2021), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The recordings are
by Cori Samuel, a LibriVox volunteer reader. The dashboard's TTS page shows this
credit; keep it there.

Not allowed (non-commercial or unclear data): any `lessac`, `ryan`, `amy`,
`hfc_female`, `semaine` or `alan` voice, `en_US-bryce-medium`, and anything
finetuned from lessac or ryan. The build fails if a baked voice's card mentions
lessac.

## Engine licence

Piper is **GPL-3.0-or-later**. We run the unmodified PyPI package as a separate
program and only talk to it over HTTP, so it puts no obligation on the bot's
code. If you ever hand this image to someone else, include the GPL text and
point to the upstream source (https://github.com/OHF-Voice/piper1-gpl). Do not
import `piper` into another Python process that you distribute.

## Changing voices

1. Pick a voice from the cleared list and listen to it at
   <https://rhasspy.github.io/piper-samples>.
2. To move to newer voice files, find the current revision at
   <https://huggingface.co/api/models/rhasspy/piper-voices> (`sha`) and set
   `VOICES_REV` in the Dockerfile.
3. Read every voice's `MODEL_CARD` at that revision. Check the dataset licence
   and that the Training line is not "Finetuned from ... lessac". Retrained
   voices say "Requires Piper 1.5 or higher"; keep `piper-tts` at 1.5 or newer.
4. Update `VOICES` in the Dockerfile **and** `TWITCH_TTS_VOICES` in
   `packages/shared/src/config/twitchChat.ts` with `provider: 'piper'` (the bot
   refuses voices that are not in that list; keep the Piper voices first),
   plus the table above and any new credits.
5. Rebuild: `docker compose --profile apps --profile tts up -d --build tts`.

Voice files are fetched from
`https://huggingface.co/rhasspy/piper-voices/resolve/<rev>/<family>/<lang>/<name>/<quality>/`,
e.g. `en_US-joe-medium` → `en/en_US/joe/medium/en_US-joe-medium.onnx`.
To bump piper-tts itself, change the version in the Dockerfile and check the
release notes at <https://github.com/OHF-Voice/piper1-gpl/releases> for changes
to `piper.http_server`.

## Classic voices with Amazon Polly

The "classic stream TTS" voices (Brian above all) are Amazon Polly **standard**
voices. They don't run in this container: the bot and the dashboard call Amazon
Polly directly with the instance's own AWS key (`packages/database/src/polly.ts`,
no AWS SDK). They show up in the dashboard's voice picker under **Classic stream
voices (Amazon Polly)**, above the free built-in Piper voices.

| Dashboard id     | Voice                         |
| ---------------- | ----------------------------- |
| `polly-brian`    | Brian (UK, male), the classic |
| `polly-amy`      | Amy (UK, female)              |
| `polly-emma`     | Emma (UK, female)             |
| `polly-geraint`  | Geraint (Welsh, male)         |
| `polly-joey`     | Joey (US, male)               |
| `polly-matthew`  | Matthew (US, male)            |
| `polly-joanna`   | Joanna (US, female)           |
| `polly-kimberly` | Kimberly (US, female)         |
| `polly-salli`    | Salli (US, female)            |
| `polly-ivy`      | Ivy (US, child)               |
| `polly-russell`  | Russell (Australian, male)    |
| `polly-nicole`   | Nicole (Australian, female)   |
| `polly-raveena`  | Raveena (Indian, female)      |

### Other languages

Every voice above (and every Piper voice) is English, so a message written in
Chinese, Japanese, Korean, Russian, Arabic or Hindi used to come out silent (Polly) or garbled (Piper).
With an AWS key set, and **Read other languages** on (the default, on the TTS
page), such a message is read by a Polly standard voice for its language
instead: Zhiyu (Chinese), Mizuki or Takumi (Japanese), Seoyeon (Korean),
Tatyana or Maxim (Russian), Zeina (Arabic) and Aditi (Hindi), male or not
like the chosen voice. The chosen voice still says "name says:" first. This
works whichever voice is chosen, Piper ones included, and the characters
count toward the same monthly limit below. The language is told from the
writing system (`ttsTextLanguage` in `apps/bot/src/lib/twitchChat/tts.ts`), so
Spanish, French and other Latin-alphabet languages stay with the chosen voice.
Chinese, Japanese and Korean messages are cut shorter than **Longest message**
(a third for Chinese, two fifths for Japanese, half for Korean), since each character takes longer to say.

### What it costs, and the safety net

- Amazon bills standard voices at **$4 per million characters**. Every
  character read counts, including the "name says:" part and the dashboard's
  Preview button (about 60 characters per new preview).
- The instance keeps its own monthly counter in Redis
  (`twitchtts:polly:chars:YYYY-MM`, UTC), shared by the bot and the dashboard.
  Characters are reserved before each call and given back if AWS refuses it
  (a call that timed out or broke off after AWS accepted it stays counted).
  Once `AWS_POLLY_MONTHLY_CHAR_LIMIT` (default 1,000,000, so about $4) would be
  passed, Polly voices are read by the free Joe voice until the next month.
- If AWS fails for any reason (no key, wrong key, AWS down, too slow), the
  message is still read, by Joe. A dashboard preview says so: "Brian isn't
  available (…), you heard the built-in voice instead."
- The TTS page shows this month's usage under the voice picker, e.g.
  "12,345 of 1,000,000 characters this month (about $0.05)".
- An AWS Budget alert (step 4 below) is the second safety net, in case anything
  else ever uses the key.

### Setting it up (about 15 minutes)

You need an AWS account and SSH access to the server. Never paste either key
into a chat, a ticket, a commit or a command line: they only go into the
server's `.env`, through the script in step 5.

1. **AWS account.** Sign up at <https://aws.amazon.com> (it needs a payment
   card). Turn on MFA for the root user, and don't create access keys for the
   root user.
2. **IAM user.** In the AWS console open **IAM → Users → Create user**. Name it
   `hopps-tts`. Leave "Provide user access to the AWS Management Console" off.
   On the permissions step choose **Attach policies directly** and attach
   **nothing**, then create the user.
3. **Its only permission.** Open the `hopps-tts` user → **Permissions → Add
   permissions → Create inline policy → JSON**, replace everything with exactly
   this, and save it as `hopps-tts-polly`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["polly:SynthesizeSpeech", "polly:DescribeVoices"],
         "Resource": "*"
       }
     ]
   }
   ```

   That is all the key can do: read text aloud and list voices. It can't
   reach anything else in the account, and `DescribeVoices` (free) is only
   used to check the key works.

4. **Budget alert.** Open **Billing and Cost Management → Budgets → Create
   budget**, pick the **Monthly cost budget** template, set **$5**, and enter
   your email. AWS emails you when the month's spend nears or passes it.
5. **Access key.** Back on the `hopps-tts` user open **Security credentials →
   Create access key**, choose **Application running outside AWS**, and
   create it. AWS shows the **Access key ID** and the **Secret access key**
   once. Save each one straight to the server's `.env` from your clipboard
   with `scripts/set-env-stdin.sh` (it reads the value from stdin and prints
   only its length):

   Copy the **Access key ID**, then on your PC run (PowerShell):

   ```powershell
   Get-Clipboard | ssh <server> bash /opt/hopps-bot/scripts/set-env-stdin.sh AWS_POLLY_ACCESS_KEY_ID
   ```

   Copy the **Secret access key**, then run:

   ```powershell
   Get-Clipboard | ssh <server> bash /opt/hopps-bot/scripts/set-env-stdin.sh AWS_POLLY_SECRET_ACCESS_KEY
   ```

   On macOS use `pbpaste |` instead of `Get-Clipboard |`. Each run should
   answer like `AWS_POLLY_ACCESS_KEY_ID saved (20 characters) in
/opt/hopps-bot/.env`. If your SSH user can't write `.env`, run the script
   with `sudo bash` instead (that needs passwordless sudo, because stdin
   carries the value). Then clear your clipboard. You can close the AWS page
   without downloading the .csv.

   **Region:** set `AWS_POLLY_REGION` the same way (`printf us-east-2 | …`).
   Accounts made with AWS's newer sign-up (the console home says "Console
   Home | <project name>") may only use their own region, and every other
   region fails with "explicit deny in a service control policy", however
   good the key is. The region is shown in the console's address bar
   (`us-east-2.console.aws.amazon.com`) and at <https://settings.aws.com> →
   Project → Additional info. Hopps uses `us-east-2`; every voice above works
   there. Without the variable Polly is called in `us-east-1`.

   Optional, the same way or by editing `.env`:
   `AWS_POLLY_MONTHLY_CHAR_LIMIT` (default `1000000`; `0` turns Polly off, and
   so does anything that isn't a whole number, such as `50k`).

6. **Restart bot and web** so they read the new `.env` (both get the whole
   file through `env_file`; `up -d` recreates the two containers because their
   environment changed, a plain `restart` would not pick it up). On the server:

   ```sh
   cd /opt/hopps-bot
   sudo docker compose -p hopps-bot -f docker-compose.yml -f docker-compose.prod.yml --profile apps up -d bot web
   ```

   This touches only `bot` and `web`. The `tts` container keeps running.

7. **Check it.** Open the dashboard's **Text to Speech** page. The Amazon Polly
   voices no longer say "(needs AWS key)" and the usage line appears under the
   picker. Pick **Brian** and press **Preview**. Save to use it on stream. The
   bot checks the key within 10 minutes; if AWS refuses it, the note under the
   picker says so (e.g. "AWS rejected the key") and messages use Joe meanwhile.

### Changing or removing the key

- **Rotate:** create a second access key on `hopps-tts`, save both values with
  step 5, restart with step 6, check a preview, then **Deactivate** and
  **Delete** the old key in IAM.
- **Pause Polly:** set `AWS_POLLY_MONTHLY_CHAR_LIMIT=0` and restart (step 6).
  Polly voices are then read by Joe.
- **Leaked key:** deactivate it in IAM at once (the policy limits the damage
  to Polly charges), then rotate.
- "AWS rejected the request (check the server's clock)" means the server's
  clock is off by more than a few minutes; AWS signatures depend on it.

Each instance has its own `.env`: the key above is only for the Hopps stack.
Any other instance offers the Polly voices with "(needs AWS key)" and reads
them with Joe until it gets its own key.
