# Stream Alerts (goal and event alerts) and Raid Party: final design

Status: design only. Nothing in the code base has been changed by this phase.
Repo root: `C:/Users/frank/OneDrive/Desktop/ReFx-Products/HeliosDiscordBot`. Paths below are relative to it.

**The request, verbatim:** "Build me a fully customizable "On screen stream alerts" for when we hit Followers/sub/bit goals, so I can customize it to play a sound/alert/gif/picture whatever i want / also add in a function where i can set up a "raid party" feature for where i get raided it plays music/gif or png/ plus i can add flashing rgb lights"

---

## 0. How the two designs were judged

| | Design A | Design B | Taken |
|---|---|---|---|
| Config shape | Two sections (`streamAlerts`, `raidParty`), goals only; "every 1" stands in for per-event alerts | One section `streamAlerts` with `alerts[]` (goal / twitch-goal / event triggers) plus nested `raidParty` | **B.** One section means fewer hunks in the uncommitted `twitchChat.ts`. Real event alerts carry sub months, cheer messages and so on, which "every 1 follower" can't. |
| Goal counting | One Redis hash per goal, with `ver` re-arming and a per-guild promise chain | Shared counters per (metric, window) with atomic `INCRBY`, plus NX "fired" keys per milestone | **B.** A goal created mid-stream sees the stream's progress straight away. It's atomic without a lock, and replays are idempotent. A's rule "fired never drops" is kept through B's long-TTL fired keys. |
| New scope `channel:read:goals` | Its own list `TWITCH_BROADCASTER_GOAL_SCOPES` | Added to `TWITCH_BROADCASTER_OPTIONAL_SCOPES` | **A. B is wrong here.** `apps/web/app/servers/[id]/twitch/tts/page.tsx:128` checks `TWITCH_BROADCASTER_OPTIONAL_SCOPES.every(...)` for TTS reward access. Adding to that list would make the TTS page tell every streamer to reconnect. |
| Picking up a scope granted later | Only after a bot restart | The owner socket restarts when the stored scope set changes | **B.** Verified: `syncOwners` (apps/bot/src/modules/twitchChat.ts:641-676) does `if (this.ownerSockets.has(id)) continue;`, so a new scope is never used until restart. |
| Overlay delivery | Every event carries its whole design and is rendered at push time | Small events (`alertId` + vars); settings sent only when their version changes; tests carry the design inline | **B.** The overlay polls once a second and the route reads the whole list (`LRANGE`). Events of 1-4 KB × 30 kept would be read every second for nothing. Settings are also needed up front for preloading. |
| Template syntax | `$(var)` | `{var}` | **A.** `$(user)` appears 34 times in `packages/shared/src/config/twitchChat.ts` and `{user}` never. The streamer already knows `$(…)` from chat alerts. |
| Settings version | Hash of the section JSON | "sha1(updatedAt + enabled), like Bonk" | **A's idea, B's mechanism.** Bonk's `settingsVersion` is a *content* hash (`bonkSettingsVersion(...)`, apps/web/app/api/bonk/[key]/route.ts:195), not `updatedAt`. Use a content hash of the section plus the on/off flags. |
| Music upload count | Music = audio rows with `byteSize > 1 MiB` (own cap, no migration) | Shares the 60-sound count, raised to 80 | **A.** No migration, and music can't crowd out Bonk sounds. |
| Sizes | Music 8 MiB, WebM 8 MiB, server cap 400 MiB | Music 10 MiB, WebM 16 MiB, cache per-file 16 MiB, server cap 500 MiB | **B's sizes.** About 5 minutes of 256 kbps music, and a 10-15 s 1080p alpha WebM. Disk is an open question (§13). |
| Media sweeper fix | Walk the TWITCH_CHAT config for `/media/` ids | Same, as `referencedMediaIds` | **Both, widened.** Walk *every* module config row of the server, so a future non-Twitch module that stores a sound is safe too. |
| Media library / delete | Future | GET list + DELETE in v1 | **Phase 2.** The fixed sweeper already clears unused audio and video. A library is nice but not needed to ship. |
| Position editing | 9-point anchor + offsets | Drag in the preview (x/y %) | **B, plus A's 9-point snap buttons** in the same editor. |
| Fonts | System font stacks | 9 self-hosted fonts via `next/font/google` | **B, trimmed to 6.** Precedent: `apps/web/components/twitch/pond-font.ts` and `public-theme.ts` already use `next/font/google`, which satisfies `font-src 'self'`. |
| Bits | Chat cheers only; `channel.bits.use` later | `channel.bits.use` counts goals when subscribed, else chat cheers; cheer *alerts* always come from chat | **B.** Power-ups and Combos count toward bit goals. The payload must be checked against Twitch docs during the build. |
| Raid party | Up to 5 presets by `minViewers` | One party, with small raids getting a raid *event alert* | **B for v1.** Tiers go to phase 2. B's event-alert variants by `min` already give small raids their own look. |
| Lights | CSS layers; colour change at least 600 ms | CSS/canvas; colour cycle at least 2 s; strobe scheduler at least 334 ms between flashes | **B's safety numbers, A's effect set** (edges by default so the face cam stays clear). |
| Flood guard | None | Bot-side bucket for event alerts (20 per 30 s) | **B.** |
| Frog Deck button | Phase 2 | Phase 2 | Phase 2 (it touches uncommitted Frog Deck files). |

**Base: Design B. Grafted from A:** the separate goal-scope list, `$(var)` templates, the byteSize-based music count, 9-point snap, edge lights by default, "Start party now" / "Stop" with audit, the strobe acknowledgement wording, and the `follow`/`follower` mapping caution (§1.1).

---

## 1. Goal alerts

### 1.1 Two goal sources, usable together

**A. Dashboard goals** (trigger `{type:'goal'}`). The streamer sets the target here.

- `metric`: `followers` | `subs` | `bits`.
- `scope`:
  - `stream`: counts while live and starts again each stream.
  - `total`: the channel's all-time number from Twitch. Followers and subs only. `bits` + `total` is refused by the schema: "Twitch has no all-time bits total — use This stream or Since".
  - `since`: counted from a moment she picks. "Start counting now" stores an ISO date. Good for subathons and goals across several streams.
- `mode`:
  - `once`: fires when the count reaches `target`, once per window.
  - `every`: fires at each multiple of `target`, for example every 50 followers.
- Subs only:
  - `countResubs` (default on).
  - `giftsCount` (default on). One per recipient; a gift bomb counts its `community_sub_gift.total`.
  - `subUnit`: `count` (default) | `points` (tier 1 = 1, tier 2 = 2, tier 3 = 6, Prime = 1, the way Twitch's own sub goals count).

**B. Twitch Creator Goals** (trigger `{type:'twitch-goal', goalTypes:[...]}`). She creates the goal on Twitch's Creator Dashboard, and our alert plays when Twitch says it's reached.

- EventSub `channel.goal.begin` / `channel.goal.progress` / `channel.goal.end` v1, condition `{broadcaster_user_id}`, on the **broadcaster** socket. They are subscribed only when the stored broadcaster token has `channel:read:goals`.
- Type mapping. **Accept both `follow` and `follower`**: EventSub's goal type and Helix's `/goals` type have been documented under different names; confirm during the build.
  - `follow` / `follower` → followers
  - `subscription`, `subscription_count`, `new_subscription`, `new_subscription_count` → subs
  - `new_bit`, `new_cheerer` → bits
- Fires when a `progress` event crosses `current_amount >= target_amount`, or as a fallback on `end` with `is_achieved: true`. It fires once per (goal id, target) through `SET twitchalerts:tgoal:<g>:<goalId>:<target> 1 EX 2592000 NX`.
- On owner session start, `helix.goals()` (GET /goals) marks goals that are already achieved, so a restart never re-fires them.
- Variables: `$(goal)` (Twitch's description), `$(count)`, `$(target)`, `$(metric)`.

**Scope handling (corrected from B):**

- Add `export const TWITCH_BROADCASTER_GOAL_SCOPES = ['channel:read:goals'] as const;` next to `TWITCH_BROADCASTER_VIEWER_SITE_SCOPES` (packages/shared/src/config/twitchChat.ts:3434).
- Spread it into the broadcaster scope list in `apps/web/app/api/twitch/connect/route.ts:59-60` (clean file).
- Do **not** touch `TWITCH_BROADCASTER_OPTIONAL_SCOPES`. That would break the TTS page's reconnect check.
- The callback already stores every granted scope and only *requires* `TWITCH_BROADCASTER_SCOPES`, so nobody is forced to reconnect.
- The dashboard reads `owner.scopes.includes('channel:read:goals')` and shows "Reconnect Twitch to use your Twitch goals" when it's missing (pattern: tts/page.tsx:126-130).

**UX:** the Goal alerts tab starts with "Where are your goals set?": **On Twitch** / **Here** / both. It states plainly that Twitch goals are exact (Twitch counts while our bot is down) and need one reconnect.

### 1.2 Counting dashboard goals (bot side, Redis)

Counters are per (metric, window), not per goal. Each event does one `INCRBY` per active window, and `old = new - delta`. That is atomic, needs no lock, and every goal on that metric reads the same count.

| Window | Key | TTL | Starts from |
|---|---|---|---|
| `stream:<streamId>` | `twitchalerts:n:<g>:<metric>:stream:<id>` | 3 d | 0 |
| `since:<epochMs>` (one per distinct `since` in enabled goals) | `twitchalerts:n:<g>:<metric>:since:<ms>` | 400 d | 0 |
| total | `twitchalerts:total:<g>:<metric>` | 7 d, refreshed | Helix (seeded silently, see below) |

**Stream id:**
- Use `state.liveStream?.id`. It's set on `stream.online` (twitchChatAlerts.ts:241) and may be `null`.
- Otherwise use `(await rt.stream(state))?.id`, which is cached by `streamCacheMs` (twitchChat.ts:928-938).
- With no stream id (offline), nothing counts toward `stream` goals, but `total` and `since` still count.

**What counts:**

| Metric | Source | Dedupe |
|---|---|---|
| followers | `channel.follow` v2 (bot socket) | `SET twitchalerts:follow:<g>:<userId> 1 EX 2592000 NX`. This is our own key, because analytics' `followSeenKey` is already set by the time we run. An unfollow and refollow within 30 days doesn't count twice. |
| subs | `channel.chat.notification`, notice types `sub`, `resub` (if `countResubs`), `sub_gift` (only when `community_gift_id` is empty; if `giftsCount`), `community_sub_gift` (`total`; if `giftsCount`). Ignore `shared_chat_*` notice types (partner channels) and gift/prime upgrades. Points come from `tier` (`1000`/`2000`/`3000`, Prime = 1). | `SET twitchalerts:seen:<g>:n:<message_id> 1 EX 3600 NX`. This survives socket reconnects; the transport `seen` set in eventsub.ts is per socket. |
| bits | If the owner socket holds `channel.bits.use`, count its `bits` (cheer, power-up, combo) and **don't** count chat cheers. Otherwise count `chat.cheer.bits` on `channel.chat.message` when `ours` (not a Shared Chat partner). | `seen:<g>:bits:<message_id or event id>` |

Bits count toward goals even when the cheer's message was moderated, because the bits were spent. Only the alert text is dropped.

**`total` correction.** `streamAlertsTick(rt, state)` is called per channel from `runAnalytics` (twitchChat.ts:~1120, every 60 s; `ANALYTICS_TICK_MS`), fire-and-forget. It only works when an enabled `total` goal exists.

- Paced by `twitchalerts:polled:<g>:<metric>`: Helix every 5 min while live, every 30 min offline.
- Followers come from `rt.helix.followerCount` (bot token, already granted). Subs come from a new `helix.subscriptionSummary()` → `{total, points}` on `rt.broadcasterHelix(state)`. `subscriberCount` is left as it is.
- **Missing cache key** (first run, expired, or a goal just made): seed silently. Set the value and fire nothing, so making "every 100 followers" at 1,234 followers doesn't play 12 alerts.
- **Otherwise:** a crossing found only by the poll (missed events) fires through the same rules, then the cache is overwritten with Helix's number.
- Events in between `INCRBY` the cache so alerts are instant.
- Sub totals are labelled "as Twitch counts it": Helix `total` includes the broadcaster's own sub.

### 1.3 Firing rules and edge cases

- **Fire once:** `SET twitchalerts:fired:<g>:<alertId>:<window>:<milestone> 1 NX`, EX 3 d for stream windows and 400 d for total/since. The key holds the milestone *value*, so changing the target makes new keys.
- **Several milestones crossed at once** (a 50-gift bomb with "every 10"): each goal fires **one** alert, showing the highest milestone (`$(target)`), and marks all crossed milestones fired. Different goals all fire. Push order: goal alerts first, then the event alert that caused them.
- **Pure helper** `crossedMilestones(old, now, target, mode)` lives in shared and is unit-tested.
- **Restart and replays:** counters and fired marks are in Redis, not on `ChannelState` (which is rebuilt on every sync). `message_id` NX dedupe plus NX fired keys make the whole path idempotent.
- **Missed events while the bot is down:**
  - `stream` and `since` lose them, and the UI says so, pointing at Twitch goals.
  - `total` is corrected by Helix.
  - A catch-up crossing fires only while live **or** while the overlay heartbeat is present. Otherwise it's marked fired silently and logged, so "1,000 followers!" never plays at a random moment.
- **Unfollow churn** (999 → 1000 → 999 → 1000): the 400-day fired key stops the repeat.
- **Goal edited mid-stream:** nothing fires on edit, only on a new crossing. If the target drops below the current count, it fires at the next qualifying crossing; the editor says "Already past this — it fires at the next one". Raising the target fires again at the new value.
- **Goal deleted while its alert is queued:** the overlay skips live events whose `alertId` is no longer in its settings. Tests carry their design inline.
- **Alert or feature switched off:** nothing is pushed, but counters keep counting, so turning it back on mid-stream is accurate.

### 1.4 Template variables (`$(var)`, single pass, like chat alerts)

| Trigger | Variables |
|---|---|
| goal | `$(goal)` name, `$(metric)` (followers/subs/bits), `$(count)`, `$(target)` (milestone reached), `$(next)` (every-mode), `$(name)` (viewer who tipped it), `$(amount)` (that event's amount) |
| twitch-goal | `$(goal)`, `$(count)`, `$(target)`, `$(metric)` |
| follow | `$(name)` |
| sub / resub | `$(name)`, `$(tier)` ("Tier 1" / "Prime"), `$(months)`, `$(streak)` |
| giftsub | `$(name)` (gifter or "Anonymous"), `$(recipient)`, `$(tier)` |
| giftbomb | `$(name)`, `$(amount)`, `$(tier)` |
| bits | `$(name)`, `$(amount)`, `$(message)` |
| raid / raid party | `$(raider)`, `$(name)` (same value), `$(viewers)` |

- Values are cleaned by the bot with `rewardAlertText` (strips control, zero-width and bidi characters; caps names at 25 and messages at 200 code points).
- `$(message)` is checked with the blocked-terms matcher and dropped on a hit.
- Rendering is single pass in the overlay, so viewer text containing `$(...)` is never expanded.
- The renderer wraps variable values in a `<span>` with the design's highlight colour. React escapes everything, so there is no HTML injection.

### 1.5 Per-event alerts (included, off by default)

Trigger `{type:'event', event, min}` with `event` ∈ follow, sub, resub, giftsub, giftbomb, bits, raid.

- `min` is the amount threshold: bits, gift-bomb size, raid viewers, or sub months.
- **Variants:** several alerts may share an event. The bot picks the enabled one with the **highest `min` ≤ amount**; ties go to the earlier one in the list (`pickEventAlert`).
- Power-ups and Combos from `channel.bits.use` (type ≠ cheer) use the bits event alert with no message. Cheers themselves come from chat, which is moderation-aware.
- **Flood guard:** a bucket per server for *event* alerts, `twitchalerts:flood:<g>`, 20 per 30 s (INCR + EXPIRE NX). Goal alerts and parties are exempt.

---

## 2. Full customisation: one design used everywhere

`streamAlertDesignSchema` (every field has a default, so `{}` parses):

| Group | Options | Defaults and limits |
|---|---|---|
| Layout | `stack-image-top`, `stack-image-bottom`, `side-image-left`, `side-image-right`, `text-over-image`, `image-only`, `text-only` | `stack-image-top` |
| Position | `x`, `y` (centre, % of canvas), `width` (5-100 % of canvas width), `rotate` (-30..30) | 50/50/40/0. Drag in the preview, plus 9-point snap buttons. |
| Visual | `media.url`: `/media/<id>.(png\|jpg\|gif\|webp\|webm)` or null; `scale` 10-200; `videoSound`; `loop` | Uploads only (CSP) |
| Sound | `sound.url`: `/media/<id>.(mp3\|ogg\|wav)` or null (null = built-in chime from `lib/reward-alert-sound.ts`); `volume` 0-100; `delayMs` 0-5000 | volume 70 |
| Duration | `mode`: `fixed` \| `media` (until the video or sound ends, capped at 60 s); `seconds` 2-60 | fixed, 8 s |
| Text | `title` (≤120), `message` (≤240), `font`, `size` 12-160 (px at 1080p), `color`, `highlight`, `weight` 400/600/800, `outline` none/thin/thick + `outlineColor`, `shadow`, `align`, `uppercase` | Colours `/^#[0-9a-fA-F]{6}$/` |
| Backdrop | `style` none/card/pill/glass, `color`, `opacity`, `radius` 0-48 | card, `#9147FF`, 85 |
| Animation | `in`/`out`: fade, slide-up/down/left/right, zoom, pop, bounce, drop, spin, flip, none; `inMs`/`outMs` 100-3000; `idle`: none/float/pulse/wiggle/shake | pop / fade / 500 / 400 |
| Extras | `effect`: none/confetti/sparkles/glow/shake-screen; `effectColors` ≤6 | none |

- **Sizes** are in 1080p units, scaled with `--u: calc(100vh / 1080)`. The OBS source, the dashboard preview and the dev preview therefore match at any size.
- **Fonts** (self-hosted with `next/font/google`, `preload:false`, in `apps/web/lib/stream-alert-fonts.ts`): Fredoka (already used), Bangers, Luckiest Guy, Press Start 2P, Bebas Neue and Nunito (already used), plus `system`.
- **Presets** ("Start from…", plain objects in `stream-alerts-form.ts`): Pond Card (the frog default), Big GIF, Lower Third, Confetti Blast, Arcade.
- **No TTS** in v1.

---

## 3. Raid Party

### 3.1 Behaviour

- **Trigger:** `channel.raid` (bot socket, `to_broadcaster_user_id`; no new scope), `raidParty.enabled`, and `viewers >= raidParty.minViewers`.
- **Cooldown:** `SET twitchalerts:partycool:<g> 1 EX <cooldownSeconds> NX`, default 120 s.
- **Dedupe:** `seen:<g>:raid:<fromId>` EX 600 NX.
- **Party versus raid alert:** when the party fires, the raid *event alert* for that raid is skipped. A raid that misses the party (too small, or inside the cooldown) gets the raid event alert if one is set.
- **Avatar:** `helix.usersById([fromId])` → `profile_image_url`. It's kept only if it starts with `https://static-cdn.jtvnw.net/` (already in the CSP `img-src`), otherwise null. Failure means no avatar.
- **Timeline (overlay):**
  1. Intro: lights and music fade in.
  2. Main: `durationSeconds` (5-300, default 30), or until the track ends when `endWithTrack` is on (capped at 300 s).
  3. Outro: music fades out, visuals animate out, lights fade.
- **Manual control (dashboard)**, all with `requireSession` + `assertCanManage`:
  - **Test party:** the unsaved party inline, `source:'test'`, sample raider "FroggoFan", 42 viewers.
  - **Start raid party now:** the saved party, optional raider name and viewer count, `source:'manual'`. Ignores cooldown and min viewers. Audited as `twitch.raid_party.start`.
  - **Stop party:** a `control: stop-party` event that jumps to the outro. Audited as `twitch.raid_party.stop`.
  - `twitchalerts:partyon:<g>` (party id, EX = duration + 10 s) shows "Party running" and enables Stop.
- **Alerts during a party:**
  - `alertsDuringParty`: `wait` (default; held, still in order) or `show` (on top).
  - `duckMusic` (default on): music drops to 30 % while an alert sound plays.

### 3.2 What can be configured

- **Music:** `tracks[]` (≤5), each `{url (music upload ≤10 MiB), volume, startAt 0-600 s, loop}`. `pick`: first | random. `fadeInMs` and `fadeOutMs` 0-5000.
- **Visuals:** `items[]` (≤12), each:
  - `url` (png/jpg/gif/webp/webm)
  - `x`, `y`, `width` %
  - `layer` back | front (relative to the lights)
  - `animation`: none, bounce, spin, float, pulse, wiggle, rain, dvd, orbit
  - `speed` 1-10, `opacity`, `delayMs`
  - Placed by dragging in the preview.
- **Text:** title (default "$(raider) is raiding with $(viewers) viewers!"), subtitle (default "Welcome, raiders!"), the same text style fields as alerts, position, animation, `showAvatar` (on) and `avatarRing` colour.
- **Lights** (on-screen, CSS layers plus one canvas):
  - `effects` (multi-select):
    - `colorCycle`: full-screen tint, `mix-blend-mode: screen`.
    - `edgeGlow`: an inset glow around the frame. On by default, because it keeps the face cam clear.
    - `beams`: 4-8 rotating conic beams from the top or corners.
    - `spotlights`: 2-5 soft sweeping circles.
    - `strobe`.
    - `confetti`: canvas, capped at 300 particles.
    - `sparkles`: disco-ball dots.
  - Default effects: `edgeGlow`, `beams`, `confetti`.
  - `palette`: `rainbow` or 2-8 hex colours. Presets: Rainbow, Frog Pond, Neon, Sunset, Ice.
  - `speed` 1-10, `intensity` 0-100 (maps to at most 0.6 layer opacity), `coverage` edges | full.
  - `strobe`: `{enabled:false, hz 0.5-3 (default 2), color, intensity ≤60}`.

### 3.3 Photosensitivity (WCAG 2.3.1: no more than three flashes in any second)

- The schema caps `strobe.hz` at 3. The renderer clamps again (`safeStrobe`), and its flash scheduler enforces **at least 334 ms between flash onsets** whatever the config says. That covers hand-edited or imported configs.
- Strobe is off by default. Turning it on shows a warning that must be ticked each time; the acknowledgement isn't stored. The warning reads: "Flashing lights can trigger seizures for some viewers. Strobe is limited to 3 flashes a second. Consider leaving it off."
- At `coverage: full` the strobe intensity is capped at 60 %. A saturated red strobe colour is toned down, with a note in the dashboard.
- Smooth effects never become flashes:
  - A colour-cycle period is at least 2 s.
  - Beams and spotlights turn at most 0.5 rotations per second.
  - Colour changes use linear interpolation.
- Beams don't flicker while strobe is on.
- The preview has a "Reduce motion in preview" toggle, and strobe plays in the preview only after a confirm click.

### 3.4 Physical RGB lights

Out of scope for v1 (see open question 1). The party event already has a stable shape a lights bridge can follow. There are two later routes:

- **From the overlay** to a LAN device (WLED, OpenRGB) over `ws://localhost` / `http://<lan>`. This needs a new per-route CSP entry for `/overlay/alerts/:path*`, copying `BONK_OVERLAY_CSP` (apps/web/next.config.ts).
- **From the bot** to a cloud API (Hue, Govee, Nanoleaf). Credentials would be kept out of config export, like deck device nonces.

---

## 4. Overlay delivery

### 4.1 One new overlay, separate from reward alerts

- **Page:** `/overlay/alerts/<key>`, link purpose `'alerts'`. It is one full-canvas 1920×1080 transparent browser source and plays goal alerts, event alerts and the raid party from one queue.
- **Reward alerts are untouched.** Reasons:
  - The reward overlay is a 640×280 card.
  - `readRewardAlert` only accepts `type:'reward'`.
  - Its on-flag and reset link belong to the Rewards page.
  - Showing reward alerts in this box is phase 2.
- **Overlay page** `apps/web/app/overlay/alerts/[key]/page.tsx`:
  - `verifyOverlayLinkKey(key,'alerts')`, else `notFound()`.
  - `robots.index=false`, `dynamic='force-dynamic'`.
  - The transparent `<style>` exactly as in overlay/rewards/[key]/page.tsx.
  - Renders `<StreamAlertsPlayer apiKey>`.
- **Link purpose `'alerts'` goes in:**
  - `TwitchLinkPurpose` and `OVERLAY_LINK_PURPOSES` (packages/database/src/twitchSongs.ts)
  - `ResettableOverlay`, `OVERLAY_LINK_PAGES` (`'alerts' → 'stream-alerts'`) and `OVERLAY_NAMES` ("Stream Alerts overlay") in apps/web/lib/overlay-links.ts
  - No migration: `OverlayLink.purpose` is a free string.

### 4.2 Poll API `POST /api/stream-alerts/[key]`

Copied from apps/web/app/api/reward-alerts/[key]/route.ts.

- `force-dynamic`, `no-store`, 1 KB body cap.
- The key is the auth: `verifyOverlayLinkKey`, else 404.
- Body: `{after: number|null, version: string|null}`.
- Reply: `{seq, alerts: StreamAlertEvent[], version, settings?: StreamAlertsOverlaySettings}`.
  - `settings` is sent only when `version` differs.
  - `version` is a short content hash (like `bonkSettingsVersion`) of the `streamAlerts` section plus the module's enabled flag.
  - Settings include the designs, the party, `general`, and a `media` list of up to 60 paths to preload.
- Per poll:
  - One DB read (the TWITCH_CHAT row, parsed with `twitchChatConfigSchema`).
  - One Redis `multi()`: `SET twitchalerts:overlay:<g> 1 EX 30`, `GET seq`, `LRANGE events -30 -1`.
  - DB or Redis failure → 503, so `after` never skips events.
  - `after:null` → no events, only `seq`, so history is never replayed.
- **Filtering:**
  - `test`, `manual` and `control` events always pass.
  - Live events need `row.enabled && streamAlerts.enabled`, and for parties also `raidParty.enabled`.
  - Events older than `STREAM_ALERT_MAX_AGE_MS = 90_000` are skipped; parties older than 30 s are skipped.
- **Rate limit:** none, matching the other overlay routes (one request per second per open source; key as auth).
- **Redis feed:**
  - `twitchalerts:events:<g>` (kept 30, TTL 600 s) and `twitchalerts:seq:<g>` (7 d).
  - Pushed by `pushStreamAlertEvent(redis, guildId, body)` in shared, reusing `BONK_PUSH_LUA` (packages/shared/src/twitchBonk.ts:498-507) with new key names.

### 4.3 Event shapes (packages/shared/src/twitchStreamAlerts.ts, no zod)

```ts
type StreamAlertSource = 'live' | 'test' | 'manual';
type StreamAlertEventBody =
  | { type: 'alert'; id: string; source: StreamAlertSource; alertId: string;
      trigger: 'goal' | 'twitch-goal' | 'event'; priority: 0 | 1 | 2;
      vars: Record<string, string | number>;
      design?: StreamAlertDesign }      // test only: unsaved editor state
  | { type: 'party'; id: string; source: StreamAlertSource;
      raider: { name: string; login: string; avatar: string | null }; viewers: number;
      party?: RaidPartyConfig }         // test only
  | { type: 'control'; id: string; action: 'stop-party' | 'skip' | 'clear' };
type StreamAlertEvent = StreamAlertEventBody & { seq: number; at: number };
```

`readStreamAlertEvent(raw)` (in `config/twitchStreamAlerts.ts`, because it needs the zod schemas) re-validates on the way out, like `readRewardAlert`. Only `source:'test'` may carry `design` or `party`, and anything bad is dropped.

### 4.4 Player (`apps/web/app/overlay/alerts/[key]/player.tsx`; pure logic in `apps/web/lib/stream-alerts.ts`)

- **Poll:** a state machine like overlay/rewards/[key]/alerts.tsx. 1 s interval, `polling` / `stopped` guards, `after` kept on errors, a 200-id seen set.
- **Lanes:**
  - **Party lane:** one at a time. One more may wait. Test and manual parties replace a running party at once, for instant dashboard feedback.
  - **Alert lane:** one at a time, `general.gapMs` (0-3000, default 600) between them.
- **Priority:** party 3 > goal / twitch-goal 2 > sub, gift, bits and raid alerts 1 > follow 0. Ties go by seq. `QUEUE_MAX = 30`; on overflow the oldest lowest-priority item is dropped.
- **Controls:** `skip` ends the current alert, `clear` empties the alert queue, `stop-party` goes to the party outro.
- **Audio** (`apps/web/lib/stream-alert-audio.ts`):
  - `HTMLAudioElement` for both sounds and music. It streams with range requests, needs no decode, and avoids `bonk-sounds.ts`'s 4 MB guard.
  - Volume = `general.masterVolume × item volume`. Fades use 50 ms steps. Handles ducking.
  - `null` sound plays `playRewardChime(volume)`.
  - `unlockStreamAlertAudio()` runs on dashboard clicks (pattern: `unlockRewardChime`). OBS doesn't enforce autoplay rules.
- **Preload:**
  - Images with `new Image()`.
  - Alert WebMs as hidden `<video preload="auto" muted playsinline>`.
  - Party visuals `preload="metadata"` until the party starts.
  - Party track 1 `preload="auto"`.
  - `/media` is `immutable` with an ETag, so CEF's cache keeps them.
- **Idle cost about zero:** nothing is rendered and no `requestAnimationFrame` runs while idle. Effects mount only while playing.

### 4.5 CSP, middleware, privacy

- **No CSP change.** The default policy (apps/web/next.config.ts) already covers it:
  - `img-src 'self'` + static-cdn.jtvnw.net (avatars)
  - `media-src 'self' blob:` (`/media/*.mp3|webm`)
  - `font-src 'self'` (next/font)
  - `connect-src 'self'`
- Never iframe the overlay in the dashboard (`frame-ancestors 'none'`). The dashboard renders the same React components directly.
- `apps/web/middleware.ts`: add `'/api/stream-alerts/'` to `LEGACY_OVERLAY_PREFIXES` (l.10-18), one line, plus a case in middleware.test.ts. Both files hold uncommitted Frog Deck work, so commit only this hunk.
- Keys are `<guildId>-<32 chars>`, which `sentry-scrub.ts` already hides.

---

## 5. Media changes

| Change | Where | Detail |
|---|---|---|
| Music kind | packages/shared/src/media.ts, upload route | `MEDIA_MUSIC_MAX_BYTES = 10 MiB`, `MEDIA_MUSIC_MAX_PER_GUILD = 15`. Form field `kind=music`, same `MEDIA_AUDIO_TYPES` and `sniffAudioType`. **Counting without a migration:** sounds = audio rows with `byteSize <= MEDIA_AUDIO_MAX_BYTES` (cap 60, unchanged); music = audio rows with `byteSize > MEDIA_AUDIO_MAX_BYTES`. Today's count is `contentType in kind.types` (route.ts:216), which gains a `byteSize` filter. |
| Video (WebM) | media.ts | `MEDIA_VIDEO_TYPES = {'video/webm':'webm'}`. `sniffVideoType` checks the EBML magic `1A 45 DF A3` and the DocType `webm` within the first 64 bytes, so MKV is refused. `MEDIA_VIDEO_MAX_BYTES = 16 MiB`, `MEDIA_VIDEO_MAX_PER_GUILD = 30`, `MEDIA_VIDEO_ACCEPT = '.webm,video/webm'`. Add `webm` to the `parseMediaFileName` regex (media.ts:97) and a third branch in `mediaPath` (:87). No MP4 in v1: OBS's CEF lacks H.264 and MP4 has no alpha. |
| Server cap | media.ts:12 | `MEDIA_MAX_TOTAL_BYTES_PER_GUILD` 200 → 500 MiB (open question 3). |
| Body cap | apps/web/lib/media-upload-limits.ts | `MAX_BODY_BYTES = max(image, audio, music, video) + 64 KiB` (≈16 MiB). The hard-coded 413 text at route.ts:184 becomes per-kind. |
| Daily cap | .env.example | Document `MEDIA_UPLOAD_BYTES_PER_USER_PER_DAY`, suggesting 250 MB on Hopps. The default stays 100 MB. |
| Serving | apps/web/app/media/[file]/route.ts | Range, 206 and 416 for `audio/*` **or** `video/*` (today only `audio`, l.52). Cache `new MediaCache(64*MB, 16*MB)` (l.10). |
| **Sweeper (must ship with the feature)** | upload route `sweepUnusedSounds` (l.263-294) | It only keeps `bonk.sounds[].url` today, so **alert sounds and raid music would be deleted an hour after the next audio upload.** Rename it `sweepUnusedMedia`, run it on sound, music and video uploads, and delete this server's audio **and** video assets older than 1 h that aren't referenced. "Referenced" = `referencedMediaIds(json)` (new, shared, bounded recursive walk for `/media/<id>.<ext>` strings) over **every `GuildModuleConfig` row of the server**. Images are still never swept. |
| Upload UI | `apps/web/components/ui/media-upload-field.tsx` (new) | `kind: 'image' \| 'visual' (image or webm) \| 'sound' \| 'music'`. Accept list and limit text come from the media.ts constants, with a size pre-check. Previews: `<img>`, `<video muted loop>`, `<audio controls>`. image-url-field.tsx and bonk-sounds-editor.tsx stay untouched. |

The production proxy has no `client_max_body_size` in the repo. 8 MB images work today, so confirm 16 MiB passes nginx on spoolroom-vps before release. The Cloudflare free plan allows 100 MB.

---

## 6. Config schema

**New `packages/shared/src/twitchStreamAlerts.ts`** (constants and pure helpers, no zod, no config import; same rule as twitchRewardAlerts.ts):

- **Caps:**
  - `STREAM_ALERTS_MAX = 40`
  - `STREAM_ALERT_SECONDS {2,60,8}`
  - title 120, message 240, name 40
  - `RAID_PARTY {secondsMin 5, secondsMax 300, secondsDefault 30, tracksMax 5, itemsMax 12, cooldownDefault 120}`
  - `STROBE_MAX_HZ = 3`, `STROBE_MIN_GAP_MS = 334`
- **Enums:** fonts, animations, `STREAM_ALERT_EVENTS`, `TWITCH_GOAL_TYPES` (including both `follow` and `follower`), `LIGHT_EFFECTS`.
- **Overlay constants:** `STREAM_ALERTS_KEPT = 30`, `STREAM_ALERT_MAX_AGE_MS = 90_000`, `STREAM_ALERTS_POLL_MS = 1000`, `STREAM_ALERTS_OVERLAY_TTL_SECONDS = 30`, `STREAM_ALERTS_SOURCE_SIZE = {1920,1080}`.
- **Path validators and normalisers** (strip origin, then test): `streamAlertVisualPath`, `streamAlertSoundPath`.
- **Helpers:** `crossedMilestones`, `pickEventAlert`, `renderStreamAlertTemplate` (→ text and highlight segments), `streamAlertVar`, `safeStrobe`, `twitchGoalMetric`.
- **Redis:** key builders, `pushStreamAlertEvent`, `streamAlertsAfter`.
- **Renderer prop types:** `StreamAlertViewProps`, `RaidPartyViewProps`, so the overlay and dashboard work packages can build in parallel.

**New `packages/shared/src/config/twitchStreamAlerts.ts`** (zod; precedent: config/twitchHomepage.ts):

```ts
export const twitchStreamAlertsSchema = z.object({
  enabled: z.boolean().default(true),           // master switch; the module grid switch still wins
  general: z.object({ masterVolume: pct(80), gapMs: int(0, 3000).default(600) }).default({}),
  alerts: z.array(streamAlertSchema).max(STREAM_ALERTS_MAX).default([]),
  raidParty: raidPartySchema,                   // §3.2, enabled:false by default
}).superRefine(/* unique ids; bits+total refused; since scope needs a date;
                  strobe in effects <=> strobe.enabled kept in sync; track/item url non-null */)
  .default({});

streamAlertSchema = { id, name (1..40), enabled, trigger: triggerSchema, design: streamAlertDesignSchema };
triggerSchema = discriminatedUnion('type', [
  { type:'goal', metric, scope:'stream'|'total'|'since', since: datetime|null, mode:'once'|'every',
    target: int 1..10_000_000, countResubs, giftsCount, subUnit:'count'|'points' },
  { type:'twitch-goal', goalTypes: TWITCH_GOAL_TYPES[] (min 1) },
  { type:'event', event: STREAM_ALERT_EVENTS, min: int 0..10_000_000 },
]);
```

Media fields use `z.preprocess(normalise, …)`, so a pasted `https://host/media/x.png` is stored as `/media/x.png`. External URLs are refused with "Upload the picture or video here." because the CSP would block them anyway.

**Edits to `packages/shared/src/config/twitchChat.ts`** (uncommitted Frog Deck file; four additive hunks, commit them with `git add -p`):

1. `import { twitchStreamAlertsSchema } from './twitchStreamAlerts';`
2. `streamAlerts: twitchStreamAlertsSchema,` in the object (after `homepage`, ~l.2930).
3. `'streamAlerts'` appended to `TWITCH_SECTIONS` (l.3310-3334).
4. `TWITCH_BROADCASTER_GOAL_SCOPES` (§1.1).

Also export the new config file from `packages/shared/src/config/index.ts` (clean), and add `export * from './twitchStreamAlerts'` to `packages/shared/src/index.ts` (uncommitted; one line).

**The save path needs nothing new:** `useSection(guildId,'streamAlerts',…)` → `saveTwitchSection` → `writeTwitchConfig` (`twitchChatConfigProblems`) → `applyTwitchChatConfig` → `applyModuleConfig`. That audits `TWITCH_CHAT_CONFIG_UPDATED` with before and after, publishes the config update to the bot, and revalidates. config-core.ts and config-transfer.ts are unchanged.

**Export and import** are automatic: no secrets, no nonces. `/media` paths resolve on the same deployment, as reward icons do today.

**Deploy-together rule** (docs/plans/FROG-DECK-DEVICE-API.md:776-781): an older bot drops unknown keys when it rewrites the config for chat edits. Ship bot and web from one commit.

---

## 7. Dashboard

- **Page** `apps/web/app/servers/[id]/twitch/stream-alerts/page.tsx` (rewards/page.tsx pattern). It provides:
  - `loadTwitchPage(id)`
  - `overlayUrl = base + '/overlay/alerts/' + overlayLinkKey(id,'alerts')`
  - `goalsScope: 'ok'|'reconnect'|'not-connected'` from the broadcaster `TwitchAccount.scopes`
  - initial status from `streamAlertsStatus` (heartbeat, `partyon`, goal progress)
- **Navigation:** `apps/web/components/dashboard-shell.tsx`, Community group, right after Chat Alerts (l.128): `{ href: t('/stream-alerts'), label: 'Stream Alerts', icon: icon(PartyPopper) }`. Short `/dashboard/twitch/stream-alerts` works automatically.
- **Editor** (`apps/web/components/twitch/stream-alerts/`, one `useSection` and one SaveBar):
  1. **Overlay card**, always on top:
     - `OverlayLinkField purpose="alerts"`.
     - "Open in OBS" / "Not open" from the heartbeat.
     - Master volume, master switch, **Skip alert**, **Clear queue**.
     - A collapsible OBS / Streamlabs setup box:
       1. Add a Browser Source and paste the link.
       2. Set 1920×1080 (any 16:9 works).
       3. Tick "Control audio via OBS".
       4. Untick "Shutdown source when not visible".
       5. Put it on top of every scene (a nested "Alerts" scene).
       6. Click Test.
  2. **Tabs:**
     - **Goal alerts:** the "Where are your goals set?" chooser. A Twitch goals panel with the reconnect hint. A list of dashboard goals, each showing name, summary ("Every 50 followers · this stream"), live progress ("23 / 50"), a toggle, and Test / Edit / Duplicate / Delete. `since` goals get "Start counting now".
     - **Event alerts:** grouped by event, with variant chips ("Bits ≥ 500").
     - **Raid party.**
  3. **Alert designer** (full-width drawer):
     - **Left, form sections:** Trigger, Visual, Sound (▶), Text (template inputs with clickable `$(var)` chips for this trigger), Style, Layout, Position (9-point snap), Animation, Duration, Extras.
     - **Right, live preview:** a 16:9 checkerboard rendering the real `<StreamAlertView>`. Drag the alert to move it; a corner handle sets width. ▶ Replay. Editable sample values.
     - **Send test to OBS:** the unsaved design inline. It returns a note when the overlay isn't open.
  4. **Raid party editor:**
     - Settings (enable, min viewers, cooldown, duration / end with track, alerts during party, duck music).
     - Music tracks (`<audio controls>` preview).
     - Visual items, dragged on the preview.
     - Text and avatar.
     - Lights: effect chips, palette presets and swatches, speed, intensity, coverage, and the Strobe sub-card with the warning tick.
     - Full `<RaidPartyView>` preview (5 s / full toggle).
     - **Test party on stream**, **Start raid party now** (raider and viewers, with a confirm), **Stop party** (enabled while `partyon`).
- **Pure form logic:** `apps/web/components/twitch/stream-alerts/stream-alerts-form.ts` (+ test):
  - `blankAlert(kind)`, `presetDesign`, `duplicateAlert`, `moveAlert`
  - `prepareStreamAlerts`, `streamAlertsProblem` (e.g. "“Big Sub” needs a target.")
  - `triggerSummary`, `varsForTrigger`, `sampleVars`
- **Server actions:** `apps/web/lib/stream-alert-actions.ts` (`'use server'`). Every action does `requireSession` + `assertCanManage`; tests, start and stop are throttled by `SET twitchalerts:test:<g> 1 PX 1500 NX` ("One test at a time").
  - `streamAlertTest(guildId, design, trigger)`
  - `raidPartyTest(guildId, party)`
  - `raidPartyStart(guildId, {raider, viewers})` and `raidPartyStop(guildId)` (both audited)
  - `streamAlertsControl(guildId, 'skip'|'clear')`
  - `resetGoalProgress(guildId, alertId)` (deletes that goal's `since`/fired keys)
  - `streamAlertsStatus(guildId)`
  - If the heartbeat is missing, actions return `{ok, note:'Sent, but the Stream Alerts overlay isn’t open in OBS…'}`.
- **Copy:** docs/DASHBOARD-STYLE.md (plain sentences, curly apostrophes).

---

## 8. Bot changes

- **New `apps/bot/src/modules/twitchStreamAlerts.ts`** (+ test). Its hooks are fire-and-forget and never throw (bonk pattern):
  - `alertsOnCheer(rt, state, chat, {moderated})`: called in the `finally` at twitchChat.ts:811-820 when `chat.cheer?.bits && ours`, regardless of `moderated`. It counts bits only if `channel.bits.use` isn't active. The event alert's `$(message)` is dropped when moderated.
  - `alertsOnNotification(rt, state, event)`: next to `bonkOnNotification` (l.825).
  - `alertsOnChannelEvent(rt, state, type, event)`: next to `bonkOnChannelEvent` (l.833). It handles `channel.follow`, `channel.raid`, `channel.goal.progress`/`.end`, and `channel.bits.use`. Unknown types already fall into this `else` branch, and the goal and bits events carry `broadcaster_user_id`, so `onEvent`'s channel lookup (l.770) works.
  - `streamAlertsTick(rt, state)`: from `runAnalytics` (~l.1120).
  - `seedTwitchGoals(rt, state, helix)`: on owner session.
  - Internals: `countAndFire`, `fireOrSkip` (catch-up visibility), the flood bucket, and `pushStreamAlertEvent`. Failures are logged as `'Twitch stream alert push failed'` and swallowed.
- **`apps/bot/src/modules/twitchChat.ts`** (clean file):
  - Import and three dispatch one-liners.
  - Tick call.
  - `subscribeWith` also returns the set of types that subscribed (202/409).
  - `ownerActive: Map<broadcasterId, Set<type>>`, reset in `onSession`, exposed as `broadcasterEvents(state)` on `ChatRuntime` (twitchChatRuntime.ts).
  - **In `syncOwners`, keep a scope signature per owner** (`[...account.scopes].sort().join(' ')`). When it changes, stop that owner socket and let the loop recreate it. `syncOwners` runs on every sync (≤2 min), so a reconnect to grant `channel:read:goals` takes effect without a bot restart.
  - Pass `account.scopes` to `broadcasterSubscriptions`.
- **`apps/bot/src/modules/twitchChatAlerts.ts`:** `broadcasterSubscriptions(broadcasterId, scopes: readonly string[] = [])` (today it takes only the id, l.391) appends:
  - `['channel.bits.use','1',cond]` when `bits:read` is held. It's a required scope, but check anyway.
  - The three `channel.goal.*` v1 types when `channel:read:goals` is held, which avoids 403 log noise.
- **`apps/bot/src/lib/twitchChat/helix.ts`:** `goals(broadcasterId)` (GET /goals) and `subscriptionSummary(broadcasterId)` → `{total, points}`.
- No new scopes on the bot token.

### Redis keys (all `twitchalerts:*`, builders in shared)

| Key | Type / TTL | Purpose |
|---|---|---|
| `events:<g>`, `seq:<g>` | list 600 s / int 7 d | overlay feed (kept 30) |
| `overlay:<g>` | 30 s | heartbeat |
| `test:<g>` | NX 1.5 s | test, start and stop throttle |
| `partycool:<g>` | NX cooldown | party cooldown |
| `partyon:<g>` | duration + 10 s | dashboard "party running" |
| `n:<g>:<metric>:<window>` | int 3 d / 400 d | goal counters |
| `total:<g>:<metric>` | int 7 d | cached Helix totals |
| `polled:<g>:<metric>` | 5 / 30 min | Helix pacing |
| `fired:<g>:<alertId>:<window>:<milestone>` | NX 3 d / 400 d | fire once |
| `tgoal:<g>:<goalId>:<target>` | NX 30 d | Twitch goal fired |
| `seen:<g>:<kind>:<id>` | NX 1 h (raid 10 min) | event dedupe |
| `follow:<g>:<userId>` | NX 30 d | follow dedupe |
| `flood:<g>` | int 30 s | event-alert bucket |

---

## 9. Tests (vitest; `.ts` only, since the include glob skips `.tsx`)

**packages/shared/src/twitchStreamAlerts.test.ts**
- `crossedMilestones`: once/every, multi-cross, exactly on target, negative delta, huge gift bomb.
- `pickEventAlert`: thresholds and ties.
- Template: single pass (viewer `$(x)` is not expanded), highlight segments, unknown variable left literal.
- `streamAlertVar` cleaning.
- Path validators: host-prefixed in, path out; svg, http and webm-as-sound refused.
- `safeStrobe`: 10 Hz → 3, full coverage ≤ 60.
- `streamAlertsAfter`.
- `twitchGoalMetric('follow')` === `twitchGoalMetric('follower')`.

**packages/shared/src/config/twitchStreamAlerts.test.ts**
- `{}` gives the defaults, and a round trip through `twitchChatConfigSchema` works.
- Refused: bits + total, `since` with no date, strobe 3.5 Hz, 41 alerts, duplicate ids.
- `readStreamAlertEvent`: only tests carry a design or party.
- `'streamAlerts'` is in `TWITCH_SECTIONS`.

**packages/shared/src/media.test.ts**
- WebM sniff, with MKV refused.
- `parseMediaFileName('…webm')` and `mediaPath` for video.
- `referencedMediaIds` on nested JSON.

**apps/bot/src/modules/twitchStreamAlerts.test.ts** (fake Redis with eval, set NX and incrby)
- Follow dedupe.
- Resubs off.
- Gift bomb counted once.
- `shared_chat_*` ignored.
- Bits source switch.
- Moderated cheer still counts.
- No stream window offline.
- Total seed is silent.
- Catch-up is skipped when not live and no heartbeat.
- Raid: min viewers, cooldown, event alert suppressed by the party, avatar host check.
- Twitch goal fires once.
- Flood bucket.
- Push failure swallowed.

**apps/bot/src/modules/twitchChatAlerts.test.ts**
- Goal types only with the scope.
- `channel.bits.use` with `bits:read`.

**apps/bot/src/modules/twitchChat.test.ts**
- A scope-signature change restarts the owner socket; the same signature does not.

**apps/web/lib/stream-alerts.test.ts**
- Poll parse.
- Off → only test, manual and control.
- Settings only when the version changes.
- Priority, overflow, lanes (wait/show), controls.

**apps/web/lib/stream-alert-lights.test.ts**
- No two flash onsets less than 334 ms apart for any config.
- Colour-cycle period ≥ 2 s.
- Palette fallback.

**apps/web/components/twitch/stream-alerts/stream-alerts-form.test.ts**
- Presets parse.
- prepare and problem messages.
- Trigger summaries.

**Route tests**
- New `apps/web/app/api/stream-alerts/[key]/route.test.ts`.
- Extend `apps/web/app/api/servers/[id]/media/route.test.ts`: music and video kinds, sound and music counts split by size, per-kind 413, sweep keeps ids referenced in any module config.

**Others**
- `apps/web/middleware.test.ts`: `/api/stream-alerts/abc` on the legacy host.
- `packages/database/src/twitchSongs.test.ts`: `isOverlayLinkPurpose('alerts')`.

**Dev previews** (`node apps/web/scripts/dev-preview.mjs`, port 3107, `DASHBOARD_PREVIEW` gate):
- `/dev-preview/stream-alerts`: a replay loop of each preset, a goal, a bits variant and a party on a checkerboard. Options `?bg=light`, `?only=party`, `?strobe=1`. Audio is muted.
- `/dev-preview/stream-alerts-dashboard`: the real editor in `DashboardShell`, GUILD_ID `100000000000000001`.
- Both are listed in apps/web/app/dev-preview/page.tsx.

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, then screenshots of both previews.

---

## 10. Work packages (owner files don't overlap)

**Order:** WP0 first. Then WP-A, WP-B, WP-C, WP-D and WP-E in parallel; WP-D stubs WP-C's views, WP-B's actions and WP-E's field until they land. Then WP-F, then integration.

### WP0: shared contracts (one builder, first)
- **New:** `packages/shared/src/twitchStreamAlerts.ts` + test; `packages/shared/src/config/twitchStreamAlerts.ts` + test.
- **Edit:**
  - `packages/shared/src/config/twitchChat.ts` (4 hunks; uncommitted file)
  - `packages/shared/src/config/index.ts`
  - `packages/shared/src/index.ts` (1 line; uncommitted file)
  - `packages/shared/src/media.ts` + `media.test.ts` (music and video constants, sniffer, regex, `mediaPath`, `referencedMediaIds`, 500 MiB)
  - `packages/database/src/twitchSongs.ts` + test (`'alerts'`)
  - `apps/web/lib/overlay-links.ts`

### WP-A: bot
- **New:** `apps/bot/src/modules/twitchStreamAlerts.ts` + test.
- **Edit:**
  - `apps/bot/src/modules/twitchChat.ts` (+ test)
  - `apps/bot/src/modules/twitchChatRuntime.ts`
  - `apps/bot/src/modules/twitchChatAlerts.ts` + test
  - `apps/bot/src/lib/twitchChat/helix.ts`

### WP-B: web API, actions, middleware
- **New:**
  - `apps/web/app/api/stream-alerts/[key]/route.ts` + test
  - `apps/web/lib/stream-alerts.ts` + test (client-safe, no Node imports)
  - `apps/web/lib/stream-alert-actions.ts`
- **Edit:** `apps/web/middleware.ts` and `apps/web/middleware.test.ts` (one line each; uncommitted files).

### WP-C: overlay and shared renderer
- **New:**
  - `apps/web/app/overlay/alerts/[key]/page.tsx`, `player.tsx`
  - `apps/web/components/twitch/stream-alerts/alert-view.tsx` (`StreamAlertView` + styles), `party-view.tsx`, `lights.tsx`, `confetti-canvas.tsx`
  - `apps/web/lib/stream-alert-audio.ts`
  - `apps/web/lib/stream-alert-lights.ts` + test
  - `apps/web/lib/stream-alert-motion.ts`
  - `apps/web/lib/stream-alert-fonts.ts`

### WP-D: dashboard
- **New:**
  - `apps/web/app/servers/[id]/twitch/stream-alerts/page.tsx`
  - `apps/web/components/twitch/stream-alerts/{editor, overlay-card, obs-setup-help, alert-list, alert-designer, trigger-fields, design-fields, preview-canvas, raid-party-editor, lights-editor, twitch-goals-panel, test-buttons}.tsx`
  - `stream-alerts-form.ts` + test
- **Edit:**
  - `apps/web/components/dashboard-shell.tsx` (one nav item and the icon import)
  - `apps/web/app/api/twitch/connect/route.ts` (spread the goal scopes)

### WP-E: media
- **Edit:**
  - `apps/web/app/api/servers/[id]/media/route.ts` + `route.test.ts` (music and video kinds, size-split counts, per-kind 413, `sweepUnusedMedia`)
  - `apps/web/app/media/[file]/route.ts`
  - `apps/web/lib/media-upload-limits.ts`
  - `.env.example`
- **New:** `apps/web/components/ui/media-upload-field.tsx`.

### WP-F: dev previews (after C and D)
- **New:** `apps/web/app/dev-preview/stream-alerts/{page,replay}.tsx`, `apps/web/app/dev-preview/stream-alerts-dashboard/page.tsx`.
- **Edit:** `apps/web/app/dev-preview/page.tsx`.

### Integration (one builder)
- Run lint, typecheck and test, and take the preview screenshots.
- Stage only this feature's hunks in the files that already hold uncommitted Frog Deck work (`twitchChat.ts`, shared `index.ts`, `middleware.ts`, `middleware.test.ts`) with `git add -p`. Never revert those changes.
- No Prisma migration.
- Deploy later, Hopps only (`bash scripts/ship-hopps.sh`), bot and web from the same commit. ReFx Assistant is frozen.

### Phase 2 (after v1, and after the Frog Deck device work is committed where noted)
1. A Frog Deck action `{type:'alerts', action:'party-start'|'party-stop'|'skip'}`. It touches `twitchDeckActionSchema`, frog-deck.ts, frog-deck-press.ts, deck-form.ts and the deck dialog, all uncommitted today.
2. A goal progress bar widget in the same overlay.
3. Raid party tiers (several parties by viewer count).
4. A media library (GET list without blobs, DELETE that refuses when in use) with a picker.
5. A "Show reward alerts in this box" switch.
6. Physical lights (§3.4).
7. A `!raidparty` mod command.

---

## 11. Risks

- **OBS CPU.** Effects are CSS-transform based, confetti is capped at 300 particles, and nothing runs while idle. Test at 1080p60.
- **Postgres size.** Media blobs live in Postgres and are read whole on cache misses. A 500 MiB server cap grows backups.
- **`channel.bits.use` and goal type names** must be confirmed against dev.twitch.tv during the build. If `channel.bits.use` is unavailable, the chat-cheer path already works.
- **Missed events** while the bot is down can't be recovered for `stream`/`since` goals. Twitch goals and `total` goals are exact.
- **Deploy order.** Bot and web ship together. The streamer reconnects Twitch once to use Twitch goals; the owner socket then resubscribes within about 2 minutes, with no restart.

---

## 12. Facts checked in the code for this design

- `TWITCH_BROADCASTER_OPTIONAL_SCOPES = ['channel:manage:redemptions']` (packages/shared/src/config/twitchChat.ts:3425). It is used by `tts/page.tsx:128` for a TTS reward check, which is why the goal scope gets its own list. `connect/route.ts:59-60` spreads the scope lists.
- `syncOwners` skips owners that already have a socket (twitchChat.ts:652) and subscribes only in `onSession` when not migrated (:656-661). `broadcasterSubscriptions(broadcasterId)` takes no scopes (twitchChatAlerts.ts:391-407).
- `onEvent` (twitchChat.ts:769-841):
  - The cheer fan-out is in a `finally` guarded by `!moderated` (:811-820).
  - Notification hooks are at :822-827, and channel-event hooks at :829-835 (an `else` for any other type).
  - `runAnalytics` runs every `ANALYTICS_TICK_MS = 60_000` (:302).
- `rt.stream(state)` is cached (:928-938). `state.liveStream.id` may be null (twitchChatRuntime.ts:77).
- Media:
  - `MEDIA_AUDIO_MAX_BYTES = 1 MiB`, `MEDIA_AUDIO_MAX_PER_GUILD = 60`, `MEDIA_MAX_TOTAL_BYTES_PER_GUILD = 200 MiB` (media.ts).
  - The upload count is by `contentType` (route.ts:216).
  - `sweepUnusedSounds` keeps only `bonk.sounds[].url` (route.ts:271-294).
  - The serve route allows ranges only for `audio/` (media/[file]/route.ts:52) and caches `MediaCache(48 MB, 8 MB)` (:10).
- Bonk's poll `settingsVersion` is a content hash (api/bonk/[key]/route.ts:195).
- `next/font/google` is already used (components/twitch/pond-font.ts, public-theme.ts, home/fonts.ts).
- `LEGACY_OVERLAY_PREFIXES` is at middleware.ts:10-18. The "Chat Alerts" nav item is at dashboard-shell.tsx:128.
- Chat templates use `$(var)`: 34 uses in twitchChat.ts, none of `{var}`.

---

## 13. Open questions for the user

1. **"Flashing RGB lights": on screen only, or your real lights too?** v1 draws the lights on the stream itself: colour washes, edge glow, disco beams, confetti, and an optional strobe capped at 3 flashes a second. Real smart lights (Govee, Philips Hue, Nanoleaf, WLED or similar) need to know which brand you own, and come later.
   **Recommended default:** on-screen lights only for now.
2. **Should every follow, sub and cheer get its own on-screen alert too, or only goals?** The design includes per-event alerts (with bigger versions for bigger cheers or raids), switched off until you turn them on.
   **Recommended default:** include them, off by default.
3. **Is it OK to raise the upload limits for raid music and videos?**
   - Each server can store up to 500 MB of uploads (today it's 200 MB).
   - Music files can be up to 10 MB, about 5 minutes.
   - Transparent WebM videos can be up to 16 MB.
   - Uploads are kept in the database, so this uses VPS disk and makes backups bigger.

   **Recommended default:** yes, after checking free disk space on spoolroom-vps.
