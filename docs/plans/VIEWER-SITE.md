# Viewer site build plan: spend Ribbits on rewards from the web

Status: plan only, nothing built. Written 2026-12-16 on `feat/ribbit-rewards`.

The Rewards feature (Ribbits-paid redeemables under `rewards` in the TWITCH_CHAT
config, the `TwitchRewardRedemption` table, the dashboard queue, `!rewards`) is
being built on this branch right now. When this plan was written **none of it
was in the tree yet**: there was no `rewards` key in
`packages/shared/src/config/twitchChat.ts` and no model in `schema.prisma`.
Re-read that diff before starting Phase 1. Field names below follow the agreed
Rewards spec and may need renaming to match it.

---

## 1. Goal and scope

**Who it's for:** viewers of thesleepyfroggo. They earn Ribbits in chat and want
to see what they can buy, buy it without typing commands, and check what
happened to their redemptions.

| MVP (Phases 1-4) | Later |
| --- | --- |
| Public rewards catalogue (no login) | Live queue page ("what's being redeemed now") |
| Sign in with Twitch | Reward images or icons |
| Balance, rank, watch time | Twitch panel or extension embed |
| Redeem with optional or required text | Push or "your reward is done" notifications |
| My redemption history (Pending / Done / Refunded) | |
| Dashboard on/off switch, per-reward "allow on web", link | QR code card for the stream overlay |
| Short `/c/<channel>` URL (decided: day one) | |
| VIP discount, free for mods (section 10) | |

**URL (decided):** `https://hopps.refx.gg/c/thesleepyfroggo` from day one, with
`/c/<channel>/me` for the signed-in page. This is the same web app, container and
tunnel host as the dashboard, so no new infrastructure is needed. The route
resolves the channel to its guild by `config->>'channel'` (or
`twitchChannelOwner` in `@refx/database`), lowercased, and 404s exactly like
`/commands/<guildId>` when the channel is unknown or the site is off. Internally
everything below is still keyed by guild id: read every `/rewards/<guildId>`
path in this plan as `/c/<channel>`. A `/rewards/<guildId>` path may redirect to
the `/c/` URL.

**Short addresses (added 2026-12-16):** the homepage channel (`HOMEPAGE_CHANNEL`)
uses `/rewards`, `/rewards/me` and `/tts` instead (plus `/commands`, `/emotes`
and `/leaderboard` for its server), e.g. `https://thesleepyfroggo.com/rewards`.
Its `/c/<channel>` addresses redirect (308) there; every other channel keeps
`/c/<channel>`. `publicPagePath` in `@refx/shared` builds every such link, for
the web and the bot alike.

**Style:** reuse the public frog and lily theme. Use `PublicChannelShell`
(`apps/web/components/twitch/public-channel-shell.tsx`), `publicTheme(channel)`
(`thesleepyfroggo` maps to `froggo`, which adds `FrogField` and `PerchedFrog`),
and `leaderboard.css` plus `commands.css`. Design mobile-first: most viewers
arrive from a chat link on a phone.

---

## 2. Viewer identity: Sign in with Twitch

**Why Twitch:** points live in `TwitchViewer`, keyed on `(guildId, userId)`
where `userId` is the Twitch numeric id. The dashboard's Discord login
(`apps/web/auth.ts`, Auth.js, Discord only) cannot be mapped to a viewer.
Always key on the Twitch **id**, never the login, because logins can be renamed.

**Flow:** a small custom flow, not Auth.js. It is kept apart from the
dashboard's trust domain.

1. `GET /api/viewer/login?guild=<id>`
   - Rate limit per IP.
   - Validate `guild` with `^\d{17,20}$`, then check that the viewer site is
     enabled for that guild.
   - Create `state = randomBytes(24)`.
   - Set the cookie `hopps_viewer_oauth` to `<state>.<guildId>`. It is
     httpOnly, sameSite lax, secure, `path=/api/viewer` and `maxAge=600`.
   - Redirect to `https://id.twitch.tv/oauth2/authorize` with
     `response_type=code`, **`scope=` (empty)** and
     `redirect_uri=${dashboardBase()}/api/viewer/callback`.
2. `GET /api/viewer/callback`
   - Compare the state with `timingSafeEqual`.
   - Re-validate the guild id from the cookie. The cookie can be edited, so
     never redirect anywhere but `/rewards/<validated id>`.
   - Exchange the code with `twitchTokenRequest` (`packages/database/src/twitchAccount.ts`).
   - Call `GET https://id.twitch.tv/oauth2/validate` to get `user_id` and
     `login`. Use helix `/users` for the display name.
   - **Revoke the token straight away** (`POST /oauth2/revoke`). No viewer tokens
     are stored, so rotating `TWITCH_CLIENT_SECRET` orphans nothing.
   - Set the session cookie, clear the state cookie and redirect.
3. Logout is a server action, `signOutViewer()`, which clears the cookie. It
   uses POST and gets Next's Origin check.

**Session cookie** `hopps_viewer`:
- Payload: `{ v: 1, sub: twitchUserId, login, name, iat, exp }`. It is HMAC-SHA256
  signed (`base64url(payload).base64url(sig)`).
- Key: `HKDF(AUTH_SECRET, "hopps-viewer-session")`. This is a distinct key, so
  the cookie cannot be confused with Auth.js or overlay keys.
- Flags: httpOnly, secure, sameSite lax, `path=/` and a 14-day expiry.
- It is not encrypted. It holds nothing secret.
- **It carries no guild or manage claims.** It is read only by the new
  `requireViewer()` and never by `auth()` or `auth-guards.ts`, so a Twitch id
  can never satisfy `isOwner` or `assertCanManage`.
- Revocation: add a `viewerSessionEpoch` to config later if needed. The
  site-wide off switch already blocks every viewer action.

**CSRF:** redeem and logout are **server actions**, which get Next's built-in
Origin check plus sameSite lax. The OAuth state cookie covers login CSRF. The
CSP has `form-action 'self'`, so "Sign in" is a plain `<a href>` navigation,
not a form POST.

**New files:**
- `apps/web/lib/viewer-session.ts`: `signViewerSession`, `readViewerSession`
  and `requireViewer`, unit tested.
- `apps/web/app/api/viewer/login/route.ts`
- `apps/web/app/api/viewer/callback/route.ts`

**Manual step for Frank:** add `https://hopps.refx.gg/api/viewer/callback` as
an OAuth redirect URI on the existing Twitch app in the Twitch dev console. No
new env vars are needed.

---

## 3. Pages

All pages are server components with `force-dynamic`. Each one calls
`publicPageAllowed('rewards')` and renders `<SlowDown/>` when over the limit,
in the page and in `generateMetadata`. A new loader `loadRewardsChannel(guildId)`
wraps `loadPublicChannel` and **404s unless all of these hold**:
- `points.enabled`
- `rewards.viewerSite` is on
- at least one reward is enabled and allowed on the web

The 404 reveals nothing, the same as the leaderboard.

| Route | Login | Content |
| --- | --- | --- |
| `/rewards/<guildId>` | optional | Catalogue. When signed in, a balance strip at the top |
| `/rewards/<guildId>/me` | required | Balance, rank, watch time, my history |
| `/api/viewer/rewards/<guildId>/state` | optional | JSON for polling (section 7) |

**Catalogue card**, one per enabled reward with `allowWeb`:
- Title, description, cost ("250 Ribbits"), and the chat command (`!hug`)
  for people who prefer chat.
- Badges: "Live only", "Offline only", "1 per stream", "You: 1 of 2 left
  this stream", "Cooldown 4:12", "Skips the queue".
- The button state is computed on the server for this viewer: Redeem /
  Not enough Ribbits (it shows the shortfall) / On cooldown / Stream offline /
  Sold out this stream / Sign in to redeem.
- With `input` set to optional or required, the card shows a text box with
  `inputHint` as the placeholder, a live character counter, and the required
  state when needed.
- A confirm sheet reads "Spend 250 Ribbits on Hug? Balance after: 1,120."
  It has a single Redeem button that is disabled while submitting.

**Me page:**
- Balance, plus the rank from a copy of the bot's `pointsRank` logic. This is a
  `count(*) where points > mine`, excluding `points.ignored`.
- Watch time comes from `formatWatchTime`.
- **History** shows the last 50 `TwitchRewardRedemption` rows for
  `(guildId, userId)`, newest first. Each row has the reward title, the cost,
  the input text, when it happened, where it came from (Web / Chat) and its
  status:
  - **Pending** (and "being checked" while it is unscreened, see section 4)
  - **Done**
  - **Refunded** (with the reason when there is one: "blocked words",
    "stream ended" or "refunded by a mod")
- A viewer with no `TwitchViewer` row sees "0 Ribbits: chat during a stream to
  start earning". They do not see an error.

**Cross-links:** extend `PublicChannelShell`. Add `'rewards'` to the
`Page` union and a "Rewards" link with the same gating. The leaderboard page
duplicates the shell markup, so add the link there too.

---

## 4. The redemption path: one shared function for chat and web

**Rule:** web and chat run **the same** server-side function, so gates,
cooldowns, limits and bookkeeping cannot drift apart. A chat redeem and a web
redeem share cooldowns and per-stream counts.

**Move or add, in `packages/database/src/`:**
- `twitchPoints.ts`:
  - Move `spendPoints`, `grantPoints` and `balanceOf` here from
    `apps/bot/src/modules/twitchPointsData.ts`.
  - Today `spendPoints` is the atomic
    `UPDATE … WHERE points >= $amt RETURNING points` and takes a tx client.
  - The bot file re-exports them, so its callers (`twitchBonk.ts`,
    `twitchChatPoints.ts`, `twitchChatTts.ts`) are unchanged.
- `twitchRewards.ts`:

```ts
redeemReward(args: {
  guildId: string;
  config: TwitchChatConfig;          // already parsed
  reward: TwitchReward;              // looked up by id from config.rewards
  viewer: { userId: string; login: string; displayName: string };
  input: string | null;              // trimmed, length-capped
  source: 'CHAT' | 'WEB';
  idempotencyKey?: string;           // web only
  now?: Date;
}): Promise<
  | { ok: true; redemption: { id: string; status: 'PENDING' | 'DONE' }; balance: number }
  | { ok: false; reason: 'disabled' | 'not_on_web' | 'ignored' | 'offline' | 'live_only'
        | 'input_required' | 'input_too_long' | 'cooldown' | 'user_cooldown'
        | 'stream_limit' | 'user_stream_limit' | 'short' | 'duplicate'; retryAfterMs?: number }
>
```

**Inside one `prisma.$transaction`:**
1. `SELECT pg_advisory_xact_lock(hashtext(guildId || ':' || rewardId))`. This
   serialises redeems of one reward across the bot and web processes, so the
   cooldown and per-stream counts cannot race.
2. Find the open `TwitchStream` (`endedAt IS NULL`) and check `whenLive` or
   `whenOffline`. The stream id is also the `perStream` scope.
3. Run DB-counted limits against `TwitchRewardRedemption`, excluding
   `REFUNDED`:
   - The last redemption of this reward sets the channel cooldown.
   - The viewer's last redemption of it sets the user cooldown.
   - A count for the stream checks `perStream`.
   - A count for the viewer and the stream checks `perUserPerStream`.
4. `spendPoints(…, tx)`. If it returns null, the result is `short` and the
   transaction rolls back.
5. INSERT the redemption with `source`, `streamId`, `input`, `cost` (a
   snapshot), `status` (`PENDING`, or `DONE` when `skipQueue`) and
   `idempotencyKey`.

**Idempotency:** add `idempotencyKey String?` with
`@@unique([guildId, idempotencyKey])`.
- The catalogue renders a fresh `crypto.randomUUID()` into each confirm form.
- A double click or a retried POST hits the unique constraint. It returns the
  original row as `duplicate` with no second spend.
- Chat redeems leave it null.

**Ask the Rewards agent for these schema additions:**
- `source` (`CHAT` / `WEB`)
- `idempotencyKey`
- `screenedAt DateTime?`
- `announcedAt DateTime?`
- `refundReason String?`
- an index on `[guildId, rewardId, createdAt]` and one on `[guildId, userId, createdAt]`

**Filtering and the chat announcement (the bot does both):**
- The blocked-term matcher is bot-only today
  (`apps/bot/src/lib/twitchChat/filters.ts`, `compileBlockedTerms` /
  `findBlockedTerm`, built on the bot's linear-time regex engine). Ban and
  timeout state is only on Twitch: no ban table exists.
- So that web input gets **identical** treatment without porting the regex
  engine to the web, web redemptions land as PENDING with `screenedAt = null`.
- A new bot tick, `runRewardOutbox` (modelled on `runTts` and the TTS
  settle/lease pattern in `apps/bot/src/modules/twitchTts.ts`):
  1. Claims unscreened WEB rows with a lease.
  2. Runs `findBlockedTerm` on the input, the same as a chat redeem.
  3. Checks the viewer is not banned or timed out. It calls Helix
     `GET /moderation/banned?user_id=` with the bot token, which already has
     `moderator:manage:banned_users`.
  3b. For text that goes on stream (a reward's input, a website TTS message)
     it also does what Twitch does before a chat message ever reaches the
     bot (`TwitchViewerChecks.chatCheck`): the chat modes from
     `GET /chat/settings` (emote-, subscribers-, followers-only with its
     minimum follow time, via `GET /channels/followers`; mods skip all, VIPs
     skip followers- and subscribers-only) and AutoMod via
     `POST /moderation/enforcements/status` (broadcaster token,
     `moderation:read`; mods are never held). Refunded `blocked`,
     `emote_only`, `subscribers_only`, `followers_only`, or `unchecked` when
     no token can ask; the lease is kept when Twitch doesn't answer.
     Verified email/phone and minimum account age can't be read by the API.
  4. On a fail, it **refunds** in one transaction: `grantPoints(+cost)` plus
     `status=REFUNDED` plus `refundReason`.
  5. On a pass, it sets `screenedAt` and `say()`s the reward's `message`
     template, built server-side from the config with `$(user)` and `$(input)`
     already sanitised. It never uses a client string.
  6. It sets `announcedAt` after the send.
- **Wake-up:** after the commit, web publishes
  `{ guildId, redemptionId }` on a new Redis channel `twitchchat:reward`. The
  bot runs the tick at once. Pub/sub is only a nudge. The DB outbox is the
  source of truth, so nothing is lost if the bot is down. It catches up on the
  next tick.
- **Stale rows:** a WEB row still unscreened when its stream ends, or after a
  configured timeout (for example 30 minutes), is auto-refunded by the same
  tick with the reason "not processed". The viewer is never left out of pocket.
- **Refunds and Done from the dashboard** keep using the Rewards agent's queue
  actions. There is one refund path for both sources.

**Input sanitising before the transaction** (shared helper in `packages/shared`):
- NFC-normalise.
- Strip control and zero-width characters.
- Collapse whitespace.
- Cap at the reward's max length (or 200).
- Reject `@mentions` of other users and links, the same as the chat path.
  Check what the Rewards agent does, and use its helper if there is one.

**Web wrapper:** `apps/web/lib/viewer-reward-actions.ts`,
`redeemRewardAction(guildId, rewardId, input, idempotencyKey)`.
- It is a server action that runs `requireViewer()`, then the rate limits,
  then loads the config fresh from the DB, then calls `redeemReward`.
- It returns `{ ok, reason, balance, retryAfterMs }` and never echoes internals.

---

## 5. Security

| Threat | Control |
| --- | --- |
| Double spend or races with chat | Atomic conditional UPDATE, advisory lock per reward, one transaction, idempotency key |
| Spamming redeems | Per-viewer limiter `ratelimit:viewer-redeem:<guild>:<twitchId>`: 6 per minute and 30 per hour. It **fails closed** for spending: if Redis is down, the request is refused |
| Scripted many-account abuse | A per-IP limiter on redeem (20/min) and on `/api/viewer/login` and `callback` (10/min), using `cf-connecting-ip` as in `public-rate-limit.ts` |
| Page scraping | `publicPageAllowed('rewards')` (120/min/IP). The state endpoint gets its own scope with a higher cap (it is polled) |
| Bad words in input | The bot screens with the same `findBlockedTerm` as chat. A blocked redeem is refunded automatically |
| Banned or timed-out viewer | The bot checks Helix at screening time and refunds with the reason "can't redeem right now". The page does not say "banned" |
| Other bots | Logins in `points.ignored` cannot redeem (`ignored` reason), checked on the web too |
| Streamer wants it off | `rewards.viewerSite` off means every viewer page and route 404s and redeem refuses. Per-reward `allowWeb` hides a single reward |
| Session forgery | HMAC cookie with an HKDF-derived key. It is read only by `requireViewer()` and has no manage claims |
| Open redirect | Redirect only to `/rewards/<validated guildId>` |
| Leaking which servers use Hopps | Plain 404 for any guild that fails the gates |
| CSP | No change: same-origin, and images only from `static-cdn.jtvnw.net`. `frame-ancestors 'none'` stays, so there is no embedding in the MVP |
| Least-privilege DB role | New columns only. No DDL at runtime. Run the migration as the superuser (`docs/HARDENING.md`) |

**Audit:**
- Every redemption row is the audit record. It holds the source, the input,
  the cost and the status.
- Refunds made by the outbox write a `TwitchModLog` row (`kind: 'points'`,
  actor `bot`), the same as dashboard refunds.
- Logins are not logged. They hold personal data and add no value.

**Abuse cases to test:**
- Two tabs redeeming at once.
- Redeeming at the cooldown boundary.
- A chat redeem and a web redeem in the same millisecond.
- A replayed idempotency key with a different reward. It must fail, so the key
  is scoped to `(guildId, key)` and the reward is checked too.
- An edited `hopps_viewer` cookie.
- A guild id for a server without the site.
- A 10 kB input.
- RTL or zero-width text.
- A redeem placed just as the stream ends.

---

## 6. Dashboard additions

These go on the Rewards dashboard page that the Rewards agent is building.
Add them there rather than in a new page.

- **Viewer site** card:
  - A toggle `rewards.viewerSite` (default **off**).
  - The public link, with a Copy button.
  - A hint to add it to the Twitch panels or the `!rewards` reply.
  - A QR code comes later. It needs a `qrcode` dependency or a server-rendered
    SVG.
- **Per reward:** an "Allow on the website" switch `allowWeb` (default **false**: opt in per reward, decided;
  only meaningful when the site is on).
- **Queue:** show a Web or Chat badge and "Checking…" for unscreened rows.
  Done and Refund work the same way for both sources.
- **`!rewards` reply:** when the site is on, it adds "or redeem at <link>".
- **Schema:** add `viewerSite` and `allowWeb` to the `rewards` config schema,
  with defaults, so old configs parse.

---

## 7. Realtime

- **Polling, not SSE.** The site runs on one node behind a Cloudflare tunnel,
  and polling is the pattern the overlays already use. SSE adds long-lived
  connections for little gain.
- `GET /api/viewer/rewards/<guildId>/state` uses `Cache-Control: no-store` and
  returns:
  ```json
  { "live": true, "balance": 1370,
    "rewards": [{ "id": "hug", "cooldownEndsAt": 1765900000000, "userCooldownEndsAt": null,
                  "streamLeft": 3, "userStreamLeft": 1, "available": true }],
    "recent": [{ "id": "…", "status": "DONE" }] }
  ```
  `balance` and `recent` are only included when signed in.
- A client island polls every 15 s while visible and pauses on
  `visibilitychange`. It ticks cooldown countdowns locally, refreshes straight
  after a redeem, and backs off to 60 s after errors.
- The server is always authoritative: a stale page can only show a button that
  the server then refuses with a clear reason.
- A live "what's being redeemed now" queue page comes later, reusing the same
  endpoint.

---

## 8. Build order, tests, rollout

### Phases

| # | Phase | Main files | Effort |
| --- | --- | --- | --- |
| 0 | Re-scout the finished Rewards diff and agree the schema additions (section 4) with it | `schema.prisma`, `twitchChat.ts` | 0.5 day |
| 1 | Shared core: move points helpers into `@refx/database`, add `redeemReward` and the shared input sanitiser, switch the chat `!<command>` path to it | `packages/database/src/twitchPoints.ts`, `twitchRewards.ts`, bot rewards module | 1.5 days |
| 1b | Role pricing: VIP discount, mods free, surface the sub multiplier (section 10) | `twitchChat.ts`, shared redemption code, Rewards dashboard page | 0.5 day |
| 2 | Viewer auth: login, callback, signed cookie, `requireViewer`, limiters | `apps/web/lib/viewer-session.ts`, `app/api/viewer/*`, `lib/viewer-rate-limit.ts` | 1 day |
| 3 | Pages: catalogue, me and history, the shell link, the mobile CSS | `app/rewards/[guildId]/page.tsx`, `me/page.tsx`, `rewards.css`, `public-channel-shell.tsx` | 1.5 days |
| 4 | Redeem server action plus the bot outbox tick (screen, ban check, announce, refund, stale refund) and the Redis nudge | `lib/viewer-reward-actions.ts`, bot `twitchRewardOutbox.ts`, `packages/shared/src/redis.ts` | 1.5 days |
| 5 | Dashboard toggle, `allowWeb`, queue badges, `!rewards` link | Rewards dashboard page | 0.5 day |
| 6 | Polling endpoint and client island | `app/api/viewer/rewards/[guildId]/state/route.ts` | 0.5 day |

The MVP is Phases 0-5 plus 1b, about 7 days. Phase 6 can ship with it or right after.

### Tests (Vitest, mirroring `twitch-connect-routes.test.ts`, `public-rate-limit.test.ts` and `twitch-public-commands.test.ts`)

- **`redeemReward`** (against a test DB or a Prisma mock with `$queryRaw`):
  - every refusal reason
  - the cooldown boundary
  - `perStream` and `perUserPerStream`
  - `skipQueue` leading to DONE
  - idempotent replay
  - two concurrent calls with one balance (exactly one succeeds)
  - refunded rows not counting toward limits
- **Viewer session:** sign and verify, a tampered payload or signature, expiry,
  the wrong version.
- **Login and callback routes:** a bad guild, the site off, a state mismatch, a
  failed token exchange, the token revoked after the identity is read, the
  redirect target pinned to the guild.
- **Rate limiters:** the window maths, fail-closed on a Redis error for redeem,
  fail-open for page views.
- **Outbox:**
  - a blocked term leads to a refund and REFUNDED
  - a banned viewer leads to a refund
  - a pass leads to `say` with the server-built text
  - a stale row is refunded
  - a lease is recovered after a crash
  - no double announce
- **Pages:** 404 for each gate, "0 Ribbits" for a new viewer, the ignored login.
- **Manual test on Hopps:** sign in on a phone, redeem live and offline, two
  tabs, a dashboard refund showing in my history, the chat announcement.
- Run `pnpm -w typecheck`, `pnpm -w test` and `bash scripts/test-scripts.sh`
  before shipping.

### Rollout

1. Merge into `feat/ribbit-rewards` after the Rewards feature itself works, or
   on a follow-up branch cut from it.
2. Frank registers `https://hopps.refx.gg/api/viewer/callback` in the Twitch dev
   console.
3. **Only after Frank's explicit approval:**
   `bash scripts/ship-hopps.sh --ref=<commit>`. The script builds, migrates
   and restarts the **Hopps** stack only. Never redeploy ReFx Assistant, which
   is frozen.
4. The site ships **off** (`viewerSite` defaults to false). Turn it on for
   thesleepyfroggo, test with one or two trusted viewers, then share the link
   in chat and the panels.
5. Rollback: turn the toggle off, which instantly 404s everything. No redeploy
   is needed.

---

## 9. Decisions (answered 2026-12-16)

| Question | Decision |
| --- | --- |
| URL | `/c/thesleepyfroggo` from day one (section 1); `/rewards` on the homepage channel's own site since the short addresses |
| Rewards on the website | Opt in per reward: `allowWeb` defaults to **false** |
| Chat announcement for web redeems | **Always** announce, the same message as a chat redeem |
| Bot offline | Accept the redeem, auto-refund if it isn't processed in time |
| Browsing | Public: anyone can see rewards and costs; sign-in only to redeem or see a balance |
| Other viewers' redemptions | Private: each viewer sees only their own history |
| Session length | 14 days, plus a dashboard "sign every viewer out" button |
| Perks | See section 10 |

## 10. Role pricing (new; applies to chat and web)

Decided perks, all configurable on the dashboard:

- **Subs earn more Ribbits.** This already exists: the Points page's sub
  multiplier (`points.subMultiplier`, currently 1x on Hopps). No new code, just
  surface it next to the reward pricing with a hint ("Subs earn 1.5x").
- **VIPs pay less.** New `rewards.pricing.vipDiscount` (percent, 0-90, default
  0). The price is `ceil(cost * (100 - discount) / 100)`, never below 1 unless
  the base cost is 0.
- **Mods redeem free.** New `rewards.pricing.modsFree` (default true). This
  covers moderators and the broadcaster. Limits and cooldowns still apply to
  them, except the per-user cooldown, which mods already skip.
- Per-reward switch: `discounts` (boolean, default true; "Role discounts" on
  the dashboard). Off = everyone pays the base cost.

Where it lives: a single pure `rewardPrice(reward, pricing, roles)` in
`packages/shared/src/config/twitchChat.ts`, next to the rewards schema (roles =
`{ broadcaster, moderator, vip }`, from `twitchRewardRoles(level)`). Rules in
order: cost 0 → 0; `discounts` off → base cost; broadcaster or moderator with
`modsFree` → 0; VIP with `vipDiscount > 0` → the discounted price (min 1);
otherwise the base cost. It's used by the chat `!<command>` path now, and by
the web redeem action and the catalogue (signed-in viewers see *their* price,
with the base price struck through) later. `!rewards` keeps listing base prices
and adds ". VIPs 20% off, mods free." when it fits. A price of 0 charges
nothing (no `spendPoints`, Points needn't be on). The redemption row stores the
cost actually charged, so refunds give back exactly that.

Dashboard: a "Pricing" card on the Rewards page (VIP discount %, the mods-free
switch, and a read-only "Subs earn 1x Ribbits" line linking to the Points
page), plus a "Role discounts" switch and a "VIPs pay N · Mods free" preview
on each reward.

Role source:
- Chat already carries badges (vip, moderator, broadcaster) on every message;
  the bot uses the chatter's level from `twitchLevelFromBadges` (highest badge
  wins), the same level that lets mods skip the per-user cooldown.
- On the web, roles come from Helix: `GET /moderation/moderators` and
  `GET /channels/vips` with the broadcaster token. Cache them per channel for
  about 5 minutes in Redis, and recheck in the bot outbox before charging.

Build order: add this as **Phase 1b** (0.5 day, chat side, can ship before the
site) and make the web side part of Phase 4.
