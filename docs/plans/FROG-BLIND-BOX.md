# Frog Blind Box: design (gate 1)

Status: **design approved by Frank on 2026-12-26, look and feel (gate 2) on 2026-12-27. Phase 1 is built and tested, and Frank said to ship it on 2026-12-27.** Frank's choices are in section 1. The box is off by default. Phase 2 starts only when Frank says go.
Written 2026-12-26 against `main` at `d8d110d`. Paths are relative to the repo root.

Viewers open a mystery box from Twitch chat with their Ribbits. It plays on stream, and the frog they pull joins a permanent collection. Phase 1 is boxes and collections. Phase 2 (trades, upgrade bets, free boxes) only gets room in the schema here.

Everything is original: frogs, names, box, animation, sounds, wording and code. The Etsy widget that inspired the idea was not opened, inspected or downloaded, and won't be.

---

## 1. Frank's decisions

Answered by Frank on 2026-12-26.

| # | Question | Decision |
|---|---|---|
| 1 | Price and limits | **150 Ribbits, 60 seconds between boxes, no per-stream limit.** All three are settings. Numbers in section 2. |
| 2 | Mods and VIPs | **Everyone pays and waits the same.** On her Rewards page mods redeem free and VIPs get 20% off; neither applies to boxes. |
| 3 | Odds | **60 / 27 / 10 / 3.** One particular Epic is a 2% pull and one particular Legendary 1.5%, so they are nearly as rare as each other. Known and accepted. |
| 4 | Who sees a full collection on the website | **Only that viewer, signed in.** The list of frogs and the odds are public. |
| 5 | Chat's wait after the reveal | **5 seconds**, adjustable from 0 to 30. |
| 6 | Boxes arriving faster than they play | **Speed up, never refuse.** Past 40 waiting, the oldest are named in chat only. |
| 7 | Frog names | **Puddle, Toadstool, Stargazer and Moonpond are fine for the gate 2 samples.** |
| 8 | Style (gate 2) | **Approved** as shown on `/dev-preview/frog-box`: the other 20 frogs follow it. |
| 9 | Where it plays on screen | **Her choice:** a setting for left, middle or right, and a size. It starts smaller at the side, so it doesn't cover her game. |

**All 24 names in section 10 are confirmed:** Frank said on 2026-12-27 that they are fine. After launch each ID stays fixed for good.

**Settled by the request or the code:**

- **Ribbits only.** No Bits, Channel Points or real money for boxes, now or for Phase 2 bets.
- **Renaming.** Built-in commands can't be renamed today: their saved settings hold only on/off, role and cooldown. Rewards and model actions can, because their settings own the name. The frog commands will work like rewards, so all three are renameable.
- **Mods work from chat.** The dashboard needs Discord's Manage Server permission, so a Twitch mod without it can't open it. Clear, give and remove are therefore also chat words (section 7).

---

## 2. The numbers behind the price

Read-only check of her live settings and balances, 2026-12-26:

- Ribbits: 10 every 5 minutes, plus 5 for people who chatted, subs earn 1.5 times. That is 120 an hour watching, 180 an hour chatting.
- 390 viewers have Ribbits. Median 80, top quarter from 150, top tenth from 410, highest 9,650.
- Current prices: bonk 100, headpat 100, shake 200, hydrate 250, survivor 1,500, TTS 2,000.

A simulation of 20,000 collections with 24 frogs at 60 / 27 / 10 / 3:

| | Boxes | At 150 Ribbits | Hours chatting |
|---|---|---|---|
| First Legendary (average) | 33 | 4,950 | 28 |
| First Shiny (average) | 35 | 5,250 | 29 |
| Full set (average) | 148 | 22,200 | 123 |
| Full set (unluckiest tenth) | 233 or more | 34,950 | 194 |

After 10 boxes a viewer owns about 8 different frogs, after 25 about 15, after 50 about 20. The start feels generous and the end is a long hunt. At 250 a full set would take about 206 hours.

---

## 3. What the code does today

Each line was checked in the code. These facts shape the design.

**Commands**
- F1. A built-in command's saved settings are only `enabled`, `permission` and `cooldown` (`packages/shared/src/config/twitchChat.ts:774`), and the bot finds built-ins in a map made from the constant list (`apps/bot/src/modules/twitchChatCommands.ts:271`). So they can't be renamed.
- F2. Dispatch order is built-in, model action, reward, custom (`twitchChatCommands.ts:322` onward).
- F3. Name clashes are caught by the config schema's `superRefine`, where rewards, model actions and built-ins count only while switched on (`twitchChat.ts:2962` onward). `twitchNameTaken` (`twitchChat.ts:3360`) is a second hand-kept list.
- F4. The bot parses the stored config with `.parse` (`packages/shared/src/config/index.ts:95`). A new section that made an old config invalid would stop the whole Twitch module.
- F5. `!accept` and `!deny` belong to duels and `!give` gives points, all in `TWITCH_DEFAULTS` (`twitchChat.ts:280`).

**Points and database**
- F6. `spendPoints` is one conditional `UPDATE` that returns null when the balance is short (`packages/database/src/twitchPoints.ts:32`). For an amount of 0 it **ignores the transaction** and reads through the global client (`twitchPoints.ts:31`), so a free box must not call it.
- F7. Reward redeems already do lock, limits, spend, record in one transaction (`packages/shared/src/twitchRewardRedeem.ts:251`). Only website redeems get a duplicate check there, not chat ones. The lock is a Postgres advisory lock per reward (`packages/database/src/twitchRewards.ts:40`).
- F8. No transaction in the repo sets an isolation level, so Postgres's default (read committed) applies.
- F9. `packages/database` doesn't depend on `@refx/shared`, so rules live in shared and the database package supplies a store.
- F10. `TwitchViewer` is keyed by server and Twitch user ID, and login isn't unique (`packages/database/prisma/schema.prisma:1075`). A viewer can have no row there at all, so collections can't hang off it.
- F11. Mod log rows are deleted after 30 days (`apps/bot/src/modules/twitchChatData.ts:187`), so they can't be the lasting record.

**Chat and Redis**
- F12. The bot sends at most 40 messages per channel in 30 seconds. Over that, a message is **dropped**, not queued. `say()` returns the same `false` for that as for a refusal by Twitch or a timeout (`apps/bot/src/modules/twitchChat.ts:133`, `:926`).
- F13. Check-ins batch replies in 5-second windows and flush on shutdown (`apps/bot/src/modules/twitchCheckIn.ts`, `twitchChat.ts:347`).
- F14. While Redis is down, Redis calls **hang** instead of failing, in the bot (`apps/bot/src/services/redis.ts:15`) and the website (`apps/web/lib/redis.ts`). Tickets already guard against this with a 1.5-second limit (`apps/bot/src/modules/tickets.ts:587`).
- F15. Repeated Twitch messages are skipped from memory only (`apps/bot/src/lib/twitchChat/eventsub.ts:129`), so a restart could let one through twice.
- F21. `helix.usersByLogin` returns an empty list both when an account doesn't exist and when Twitch fails (`apps/bot/src/lib/twitchChat/helix.ts:127`).

**Overlays**
- F16. The reward, Stream Alerts and Bonk overlays poll once a second and don't report which events they played. A refreshed reward or Stream Alerts overlay replays nothing (`apps/web/lib/reward-alerts.ts`).
- F17. `BONK_PUSH_LUA` numbers and stores an event in one atomic step (`packages/shared/src/twitchBonk.ts:498`).
- F18. The bot already reads an overlay's heartbeat before a paid throw and wants it under 10 seconds old (`apps/bot/src/modules/twitchBonk.ts:56`, `twitchBonk.ts:482` in shared).
- F19. Stream Alerts drops a "clear" after 30 seconds but keeps alerts for 90 (`packages/shared/src/twitchStreamAlerts.ts:803`), so an overlay that reconnects in between can play alerts that were cleared. Frogs must not copy that.
- F20. A global rule freezes animations when Windows has them turned off (`apps/web/app/globals.css:236`). Stream Alerts gets past it with `Motion` and `ForceMotion` (`apps/web/components/twitch/stream-alerts/motion-layer.tsx`).

**Live settings:** `frogbox`, `frogs` and `showfrog` clash with nothing: no built-in name or alias, and none of her 7 custom commands, 5 rewards or 3 model actions. Her check-ins are switched off, and her `!ribbit` is a custom command. That matters for Phase 2's "free boxes from check-in streaks".

---

## 4. Database

One additive migration, two tables. The old bot and web keep working while it runs, which matters because migrations run before the new containers start (`scripts/ship-hopps.sh`).

```prisma
/// One viewer's holding of one frog. Kept for good.
model TwitchFrog {
  guildId   String
  /// Twitch's numeric id, never the login.
  userId    String
  /// Permanent catalogue id (packages/shared/src/frogs.ts).
  frogId    Int
  /// Regular copies, 0-4: the fifth becomes a Shiny.
  copies    Int      @default(0)
  shinies   Int      @default(0)
  firstAt   DateTime @default(now())
  updatedAt DateTime @updatedAt
  guild     Guild    @relation(fields: [guildId], references: [id], onDelete: Cascade)

  @@id([guildId, userId, frogId])
}

/// Every change to a collection, in order. Never edited, never pruned.
model TwitchFrogChange {
  id           String   @id @default(cuid())
  guildId      String
  userId       String
  /// Names as they were at the time, for display only.
  login        String
  displayName  String
  /// open | give | remove. Phase 2 adds more, so this is text, not an enum.
  kind         String
  frogId       Int
  copiesDelta  Int
  shiniesDelta Int
  /// What they held right after this change, so it can be announced exactly.
  copiesAfter  Int
  shiniesAfter Int
  /// How many different frogs they owned right after it.
  ownedAfter   Int
  /// Points actually charged (0 for free, give and remove).
  cost         Int      @default(0)
  streamId     String?
  /// "chat"; Phase 2: "raid", "sub", "checkin"...
  source       String   @default("chat")
  /// Who did a give or remove: "twitch:<user id>:<login>" or "dashboard:<discord id>".
  by           String?
  /// What caused it: "chat:<message id>" or "dash:<random id>". The dashboard
  /// form keeps its id until the server confirms, so a second click reuses it.
  /// Stops a repeat from counting twice.
  requestKey   String?
  /// Phase 2: ties the rows of one trade or bet together.
  refId        String?
  createdAt    DateTime @default(now())
  guild        Guild    @relation(fields: [guildId], references: [id], onDelete: Cascade)

  @@unique([guildId, requestKey])
  @@index([guildId, userId, createdAt])
  @@index([guildId, createdAt])
}
```

The SQL also gets `CHECK ("copies" BETWEEN 0 AND 4)` and `CHECK ("shinies" >= 0)`, so a bug fails loudly instead of saving nonsense.

- **Two tables, because they do different jobs.** The first answers "what do I own" quickly. The second is the history: recent openings, cooldowns, limits, and who gave or removed what. Adding up the history always equals the collection, which is testable and means a collection can be rebuilt.
- **A fifth copy** is saved as copies −4, Shiny +1.
- **"Owned" means copies or Shinies above 0.** A row can drop to 0 and 0 after a remove. One shared helper decides this for the count, `!frogs`, `!showfrog` and the website.
- **Resetting points on the dashboard doesn't touch frogs.** Nothing in Phase 1 wipes a collection. The dashboard's config export doesn't include frogs either; the database backup does.
- **Room for Phase 2:** new `kind` and `source` values, plus `refId`. Open trades and unused free boxes will each need a table of their own, added then. One trade writes four rows (each side loses one and gains one) and a bet up to two. They share a `refId`, and only one of them carries `requestKey`.

---

## 5. Opening a box

**Checks before the database** (cheap, no charge): the feature is on, the message is from our own channel (not a Shared Chat partner), the chatter isn't on the ignored list, has the role, the stream is live if required, and Points are on if a box costs anything.

**One transaction**, in this order:

1. Take a lock for this viewer: `pg_advisory_xact_lock(hashtext('twitchfrogs:<guild>'), hashtext(<user id>))`.
2. If this Twitch message already opened a box, stop and say nothing: it was handled the first time.
3. Check the cooldown and per-stream limit from the history rows, so a restart can't reset them. Only `open` rows count, so a gift from a mod never starts a wait or uses up a box. The time saved on the row comes from the same clock as this check, read after the lock.
4. If the price is above 0, `spendPoints(..., tx)`. Null means too few points: stop.
5. Roll the frog (below).
6. Add the frog and merge, in one statement:

```sql
INSERT INTO "TwitchFrog" ("guildId","userId","frogId","copies","shinies","firstAt","updatedAt")
VALUES (..., 1, 0, NOW(), NOW())
ON CONFLICT ("guildId","userId","frogId") DO UPDATE SET
  "copies"  = ("TwitchFrog"."copies" + 1) % 5,
  "shinies" = "TwitchFrog"."shinies" + ("TwitchFrog"."copies" + 1) / 5,
  "updatedAt" = NOW()
RETURNING "copies", "shinies";
```

7. Count the viewer's different frogs, for "12 of 24".
8. Write the history row, with what they now hold.

`copies = 0` after an add means it merged. `copies = 1` with no Shinies means it's new to them.

If any step throws, nothing happened: no charge, no frog, no history row.

**Remove** is its own statement. Adding −1 through the insert above would always break the 0-to-4 check, because Postgres checks the inserted row first. It takes one copy, and if only Shinies are left it breaks one back into 4 copies:

```sql
UPDATE "TwitchFrog" SET
  "copies"  = CASE WHEN "copies" > 0 THEN "copies" - 1 ELSE 4 END,
  "shinies" = CASE WHEN "copies" > 0 THEN "shinies" ELSE "shinies" - 1 END,
  "updatedAt" = NOW()
WHERE "guildId" = ... AND "userId" = ... AND "frogId" = ... AND ("copies" > 0 OR "shinies" > 0)
RETURNING "copies", "shinies";
```

So a remove exactly undoes a mistaken give, even one that made a Shiny. No row back means they don't own it: nothing is saved and the mod is told.

**Give and remove** use the same transaction without the price, limits and roll: lock, repeat check, change, count, history row. A lost COMMIT is checked the same way as for a box.

**Why simultaneous opens are safe**

| Case | What stops it |
|---|---|
| One viewer, two boxes at once | The viewer lock: the second waits, then sees the first one's cooldown and balance. |
| Spending the same points on a box and a TTS at once | `spendPoints` is a conditional update, so only what's really there can be spent. |
| Two fifth copies at once | The viewer lock, and the merge is one statement. |
| Give or remove during an open | They take the same viewer lock. |
| Different viewers | Different locks, so they open side by side. (Two viewers whose IDs hash alike would only wait for each other.) |
| The same Twitch message twice | Step 2, with the unique key behind it. |
| The connection drops during COMMIT | Take the viewer lock again, then look the message up. The lock waits until the first try has truly finished, so the answer is reliable. Found: announce it. Not found: nothing was charged. If the lookup fails too, say "I couldn't confirm that box, check !frogs" and never claim nothing was taken. |

The lock always comes before the viewer's points row, matching reward redeems, so the two can't deadlock. No Twitch or Redis call happens inside the transaction. A Phase 2 trade will lock both viewers in a fixed order.

**The roll.** Odds are held in tenths of a percent. `randomInt(1000)` from `node:crypto` picks the rarity, then a second `randomInt` picks evenly among that rarity's active frogs. The random source is passed in so tests can control it.

**Per-stream limit** (off by default) uses the stream's ID. If the limit is on and Twitch can't give an ID while she's live, the box is refused with "try again in a minute", as rewards do. With live-only switched off, boxes opened offline count since the last stream ended, as reward limits do.

---

## 6. Overlay

### 6.1 Events

`packages/shared/src/twitchFrogs.ts`, modelled on `twitchRewardAlerts.ts`, with its own Redis scripts for pushing, polling and clearing.

| Redis key | Holds | Kept |
|---|---|---|
| `twitchfrogs:events:<guild>` | last 50 events | 10 minutes |
| `twitchfrogs:seq:<guild>` | event counter | 7 days |
| `twitchfrogs:overlay:<guild>` | "the overlay is open" | 20 seconds after the last poll |
| `twitchfrogs:player:<guild>` | which open copy of the overlay reports | 10 seconds |
| `twitchfrogs:played:<guild>` | "played up to number N" | 10 minutes |
| `twitchfrogs:cleared:<guild>` | "cleared up to number N" | 10 minutes |
| `twitchfrogs:copies:<guild>` | which copies of the overlay are open, for the dashboard's warning | short-lived |

```ts
type FrogEvent =
  | { type: 'box'; id: string; source: 'chat' | 'test'; viewer: string;
      frog: { id: number; name: string; rarity: Rarity };
      isNew: boolean; copies: number; shinies: number; merged: boolean;
      owned: number; total: number;
      settings?: { volume: number; position: 'left' | 'center' | 'right'; size: number } } // tests only
  | { type: 'collection'; id: string; viewer: string;
      frogs: { id: number; rarity: Rarity; copies: number; shinies: number }[] }
  | { type: 'show'; id: string; viewer: string;
      frog: { id: number; name: string; rarity: Rarity };
      copies: number; shinies: number };
```

- A box's `id` is its history row's ID, so a repeat is recognised even after a reload of the event list. The overlay remembers the last 200 IDs.
- The event carries the frog's name and rarity. An overlay left open across an update can still show a frog it has no drawing for, using a plain stand-in.
- **Numbers never go backwards.** If the counter has expired or Redis was wiped, it restarts from the current time in milliseconds, which is above any earlier number. The overlay ignores a missing counter instead of starting again from 0. Otherwise an overlay left open for a quiet week would report an old, too high number and chat would spoil every box.
- Events not picked up within 60 seconds are ignored.
- Everything is checked again on reading, and names are cleaned as in reward alerts.

### 6.2 Polling

`POST /api/frog-box/<key>` once a second with `{ after, played, instance, obs }`. One small Redis script refreshes the open marker, saves `played`, and returns new events and the cleared number.

- **`played` is a single number:** everything up to it has been revealed or skipped. It's sent with every poll, so a lost one repairs itself, and it stays tiny however long the line is.
- **Only one open copy reports.** A copy in OBS takes over from a normal browser tab, and a copy that goes quiet for 10 seconds loses its turn. Without this, a forgotten tab with an empty line would play a box first and spoil it. The dashboard says when the overlay is open in more than one place.
- Redis gets 1.5 seconds to answer, then the route returns 503 and the overlay keeps its place. Polls time out after 3 seconds, so one slow poll can't look like a closed overlay.

A report only releases a chat message. It can't change a collection.

### 6.3 One at a time

- Everything plays in one line, in order. A viewer's own `!frogs` or `!showfrog` is refused while their box is waiting (section 8).
- **Normal** (2 or fewer waiting): about 8 seconds. The box hops in, wiggles, opens at about 4 seconds, the frog shows with name, ID, rarity and copies, then leaves.
- **Quick** (more than 2 waiting): about 3 seconds, opening at about 1.2, so the name stays up long enough to read. Every box has the same build-up, so its length never gives a Legendary away. A Legendary or new Shiny stays longer *after* it appears.
- **Merging** adds about 2.5 seconds: five copies hop together and become the Shiny. It counts as revealed only once the Shiny has formed.
- **Over 40 boxes waiting:** the oldest waiting one is skipped. Chat names it when the next one plays.
- **`!frogs` card**, about 8 seconds (4 in a rush): all 24 frogs in a grid, owned in colour, missing as silhouettes, each with its ID, copies and Shinies, plus "12 of 24".
- **`!showfrog` card**, about 5 seconds (3 in a rush): the frog large, with name, ID, rarity, copies and Shinies.
- At most 3 cards wait. Extra ones are dropped, because chat has replied as well.
- **Clear** saves "cleared up to N". The overlay then removes everything up to N, on screen or waiting. As a saved number rather than an event, it still works after a dropped connection, which avoids F19. Nothing owned changes, and chat names the skipped frogs.
- Each step has a timer behind it, and a drawing that crashes is skipped. The line can't get stuck.

### 6.4 The page

`/overlay/frogs/<key>`: transparent, 1920x1080, scaled with the source as Stream Alerts does. Names, IDs and the 24-frog card must stay readable at 960x540; gate 2 checks that. New link purpose `frogs`, with the usual copy and reset on the dashboard; that needs no migration because the purpose is plain text. Sounds are made in the browser like the reward chime, with a volume setting. Motion uses `Motion` / `ForceMotion` (F20) and avoids newer CSS that OBS's older browser lacks.

---

## 7. Commands

| Command | Who | Does |
|---|---|---|
| `!frogbox` | chosen role | Opens a box |
| `!frogbox odds` | everyone | Says the odds and price |
| `!frogs` | everyone | Shows their collection for about 8 seconds. Chat says "12 of 24, 2 Shiny" and gives the page link |
| `!showfrog 7` (also `#7`, `#007`) | everyone | Shows that frog for about 5 seconds, and chat says which one. Refused with a message if they don't own it, the ID doesn't exist, or the overlay isn't open |
| `!frogbox clear` | mods | Clears the screen and the line |
| `!frogbox give <user> <id>` | mods | Adds one copy (and merges if it's the fifth) |
| `!frogbox remove <user> <id>` | mods | Removes one copy. If only a Shiny is left, it breaks back into 4 copies |

- **Names** live in the frog settings, each with up to 5 aliases, like rewards. They're only claimed while the feature is on. Turning it on with a clash is refused with a message naming the other command.
- **Mod words under `!frogbox`** follow `!tts skip` and `!points add`. The bot checks for moderator itself, and ignores the words from anyone else rather than charging them for a box.
- **Any other word** after `!frogbox` still opens a box.
- **Give and remove** look the name up on Twitch first, because old logins get reused by other people. If Twitch doesn't answer, nothing changes and the mod is asked to try again; that needs a new lookup, because today's can't tell "no answer" from "no such user" (F21). Only when Twitch says the account is gone does remove use our own records, and only if exactly one viewer matches. The dashboard picks viewers by Twitch ID. The reply says exactly what changed. It's saved in the history with who did it, and in the mod log as a new `frog` kind. From the dashboard it's in the audit log too.
- **Mods wait for the cooldown too.** On most other commands they skip it.
- `!frogs` and `!showfrog` share a per-viewer wait of 30 seconds. Every answer with the collection starts it, overlay open or not. A refusal doesn't. `!frogbox odds` has a 5-second wait for the whole channel. Without these, a few people repeating a command could use up the send budget.
- Error replies go to one person at most once every 10 seconds, as elsewhere.

---

## 8. Keeping the reveal a surprise

**With the overlay open**

1. The box is saved and its event pushed. The bot keeps the reply, with the event's number, and says nothing yet.
2. The overlay plays it, and its next poll says "played up to N".
3. While replies are waiting, the bot reads that number once a second. Every reply up to N is released, including any the overlay lost or skipped.
4. The bot waits the chat delay (5 seconds), then posts. Replies due within the same 5 seconds go out as one message of up to 450 characters.

> @Lily opened a box: Stargazer #18, Epic, NEW! 12 of 24.
> @Lily's fifth Puddle #1 made a Shiny Puddle!
> Boxes: @Lily Stargazer #18 (Epic, new) · @Tad Puddle #1 (Common, 3 copies) · @Fern Moonpond #23 (LEGENDARY, new)

If 3 or more boxes are ahead, chat gets one batched "4 boxes in line" note so nobody thinks theirs was lost. `!frogs` or `!showfrog` while your own box is still waiting answers "your box is still opening", so neither can spoil it.

**When the bot stops waiting**

| Situation | What happens |
|---|---|
| Overlay not open, or the event couldn't be pushed | Chat names the frog straight away |
| Redis doesn't answer in 1.5 seconds when a box is opened | Same |
| Redis misses a check while boxes are waiting | Skipped and tried again next second. After about 20 seconds of misses it counts as a closed overlay |
| Overlay closes with boxes waiting | Noticed after about 20 seconds; everything waiting is posted |
| Overlay refreshed with boxes waiting | The lost ones are released when the next box plays, or by the next rule |
| Overlay open but no progress for 45 seconds | Every reply that has itself waited 45 seconds is posted. A box opened a moment ago keeps its surprise |
| Any reply older than 5 minutes | Posted |
| Feature turned off, or channel removed | Everything waiting is posted straight away |
| Bot shuts down | New boxes are refused, ones being saved get a moment to finish, then everything waiting is posted |
| Send budget used up | Tried again in the next window, up to 5 minutes. Only this case is retried: after a refusal by Twitch or a timeout, a second try could post twice or loop forever |

The retry rule needs the bot's send function to say *why* a send failed, which it doesn't today (F12).

**Known limits.** A chat reply can be lost if the bot crashes, or if it shuts down with its send budget used up. A frog can't: it's on the viewer's page and in recent openings. A viewer who refreshes their own page can see their own frog a few seconds early.

---

## 9. Settings

New section `frogBox` in the Twitch config:

| Setting | Default | Range |
|---|---|---|
| `enabled` | **off** | |
| `open`, `collection`, `show` (each `command` + `aliases`) | `frogbox`, `frogs`, `showfrog` | normal command-name rules |
| `cost` | 150 | 0 = free |
| `cooldown` | 60 seconds | 0 to 86,400 |
| `permission` | everyone | the usual roles |
| `perStream` | 0 = no limit | 0 to 100 |
| `liveOnly` | on | |
| `odds` | 60 / 27 / 10 / 3 | one decimal, must total exactly 100 |
| `cardCooldown` | 30 seconds | 0 to 3,600 |
| `chatDelay` | 5 seconds | 0 to 30 |
| `volume` | 60 | 0 to 100 |
| `position` | right | left, middle or right |
| `size` | 70% | 50 to 100% |

- **Old configs still parse:** every field has a default, and a clash or bad total can only come from settings someone has saved with the feature on.
- `position` and `size` apply to boxes and `!showfrog`. The `!frogs` card always plays large in the middle: 24 frogs can't be read any smaller.
- Odds are compared in whole tenths, so 33.3 + 33.3 + 33.3 + 0.1 counts as 100. A rarity may be set to 0.
- If Points are off and a box isn't free, the settings page warns and `!frogbox` says boxes are closed. It isn't a save error, because that would block saving the Points page.
- Bot and web must ship together. An older bot that saves the config from chat (for example `!addcmd`) would drop the new section.

**Dashboard page** `/twitch/frogs`, under Community, in the flat night style: settings and odds with a running total, overlay link and reset, **Send test box**, **Clear screen**, recent openings (last 50), and give or remove with a viewer lookup.

**Send test box** pushes an event marked `test` with a made-up viewer. It never touches the database or chat, and works while the feature is off so she can set up OBS first. It says so when the overlay isn't open.

**Viewer page** `/frogs` (long form `/c/<channel>/frogs`): every frog with its ID and rarity, and the odds, for anyone. Signed-in viewers see their own in colour with copies, Shinies and progress, and silhouettes for the rest. It has its own open/closed check, because the rewards page's check also needs a web reward. Opening boxes from the website isn't in Phase 1.

---

## 10. Frogs and art

The catalogue is data in `packages/shared/src/frogs.ts`: `{ id, name, rarity, retired }`. Drawings live in `apps/web/components/twitch/frogs/`, one per ID. A new frog is one line of data and one drawing. Retired frogs are never rolled but stay in collections, and count toward a viewer's total only if they own one.

Working names. Gate 2 draws the four in **bold**.

| Common (10) | Rare (7) | Epic (5) | Legendary (2) |
|---|---|---|---|
| **1 Puddle**: round, plain green | 11 Gingham: picnic bandana | **18 Stargazer**: night-blue, star freckles, telescope | **23 Moonpond**: crescent moon, nightcap |
| 2 Clover: leaf on head | **12 Toadstool**: wide mushroom cap | 19 Captain Reed: paper-boat hat | 24 Lotus Regent: lotus crown, lily cape |
| 3 Pebble: small, grey, flat | 13 Marmalade: sits in a jam jar | 20 Tealeaf: peeks out of a teacup | |
| 4 Biscuit: tan, crumbs | 14 Parcel: mail satchel | 21 Snowdrop: scarf and earmuffs | |
| 5 Dewdrop: droplet-shaped | 15 Bluebell: flower bonnet | 22 Boogie: headphones, mid-dance | |
| 6 Fern: curly frond tail | 16 Mocha: barista apron | | |
| 7 Muddle: muddy boots | 17 Lantern: holds a firefly jar | | |
| 8 Button: tiny, big eyes | | | |
| 9 Drizzle: rain hat | | | |
| 10 Snooze: lying down asleep | | | |

They avoid names already in use: Professor Hopps, froggo, Nala, and the Minecraft ranks Tadpole, Froglet, Frog and Bullfrog.

- **Style:** flat cream, cocoa and sage with thick cocoa outlines, like the Ribbit Retreat pages and stream stickers. Each frog has its own outline shape, so silhouettes are told apart.
- **Parts:** body, eyes, mouth, arms and prop are separate layers for blinking, hopping and the reveal. The existing `frog()` drawing has no colour or shape options and many pages use it, so these are new drawings.
- **Shiny** is a treatment over any frog: shifted colours, a moving gleam and sparkles.
- Inline SVG with flat fills needs no change to the site's security policy.
- **If Frank supplies artwork, it replaces the drawings.** Files served from our own site also fit the security policy.

---

## 11. When things go wrong

| Problem | Result |
|---|---|
| Too few points | Nothing charged. "a box costs 150 Ribbits, and you have 80." |
| Cooldown, limit, offline or wrong role | Refused before any charge, with the reason |
| Postgres down before the save | "that box didn't open. Nothing was charged." Nothing saved |
| Postgres lost during the save | Checked again under the lock (section 5). If that fails too, chat says it couldn't confirm |
| Saved, but Redis is down | Chat names the frog; no animation. A late event is under 60 seconds old and harmless, or too old and ignored |
| Overlay closed or refreshed mid-box | The frog is safe. The animation isn't replayed; chat names it |
| Two copies of the overlay open | Both play it, but only one reports, with OBS first (section 6.2). The dashboard warns about it |
| `!showfrog` with the overlay closed | Chat says the frog overlay isn't open, and the wait doesn't start |
| OBS source hidden | Boxes play unseen and chat still names them. Setup notes cover the source options |
| Viewer renames | Same Twitch ID, same collection |
| Someone takes an old login | Different ID, so an empty collection |
| Bot restarts mid-stream | Cooldowns and limits come from the database |
| Feature turned off with boxes waiting | The overlay finishes what it already has, chat names every waiting frog at once, collections stay. Clear screen on the dashboard still works |
| A mod clicks Give twice on the dashboard | The form keeps the same key until the server confirms, so the repeat only shows the saved result |
| A frog is retired | Owners keep it; nobody can pull it |

---

## 12. Tests

**Rules** (in memory, `packages/shared`)
- Odds must total 100: 99.9 and 100.1 refused, decimals handled, a 0 rarity never rolled, every edge of the roll lands in the right rarity.
- Catalogue: the 24 IDs, names and rarities frozen in the test; every rarity has an active frog; retired frogs never rolled; every ID has a drawing.
- Old configs: `{}`, a config without `frogBox`, and one with a custom command called `frogs` all parse, with the feature off.
- Name clashes: refused from both sides while on, ignored while off, aliases included.
- Events: bad ones ignored, stale ones ignored.

**Opening a box**, run on both a pretend store and real Postgres, as `apps/web/lib/minecraft-watch.test.ts` does
- 12 opens at once by one viewer with points for 3 and no cooldown: exactly 3 boxes, balance never below 0. With the cooldown on: exactly 1.
- Fifth copy: 4 copies and 0 Shinies becomes 0 and 1. Two opens at once at 4 copies give 1 copy and 1 Shiny.
- Too few points, and a failure forced at each step: nothing changed.
- Free box for a viewer with no points row.
- Same message twice: one box, one charge.
- Renamed viewer keeps the collection; a new account on the old login starts empty.
- Give and remove, including during an open, removing something not owned, and give then remove at 4 copies ending where it began.
- Removing the last copy lowers the count, `!showfrog` refuses it, and pulling it again counts as new.
- A give doesn't start a cooldown or use up a per-stream box.
- A lost COMMIT, both when it had saved and when it hadn't.
- The history always adds up to the collection.

**Bot:** batching, one missed Redis check with 30 waiting, each row of the "stops waiting" table, budget refused then retried, Twitch refusal and timeout not retried, shutdown with a box half saved, a Twitch failure during remove, Shared Chat messages ignored, mod words from non-mods ignored, IDs like `#007`.

**Overlay:** repeated events play once, an expired counter with the overlay left open, one slow poll with boxes waiting, a refresh with 10 waiting, two copies open, quick mode, the 40 limit, clearing 40 boxes, a clear during a dropped connection, a crashing drawing, Redis hanging. Then watched in a browser with at least 10 boxes queued.

**Existing lists that need the new entries:** overlay links, dashboard nav, channel tabs, short addresses, middleware.

The real-Postgres tests are skipped with `VITEST_SKIP_INTEGRATION=1`, which is how the handoff runs them locally. For gate 3 I'll run them against a throwaway local database, never the live one. CI runs them too, but only after a push, which needs your OK.

Not testable here: real OBS and real stream delay. Those stay untested until Frank tries them.

---

## 13. Build order for gate 3

1. Shared: catalogue, odds and roll, `frogBox` settings with clash checks, event contract.
2. Database: migration, store, the transaction and its tests.
3. Bot: commands, waiting replies, give, remove and clear.
4. Web: overlay and API, dashboard page, viewer page, public commands page.
5. The other 20 frogs, in the style approved at gate 2.
6. Gate 4: typecheck, lint, tests and the web build with the handoff's commands, results shown to Frank, and `docs/HANDOFF.md` updated.

Places that are easy to forget, all hand-kept lists:

- **Config:** `TWITCH_SECTIONS`, `twitchNameTaken`, the `superRefine` clash checks, item labels in `twitchChatConfigProblems`.
- **Bot:** the shutdown list in `twitchChat.ts`.
- **Commands:** the bot's dispatch and its `!commands` fallback list, `apps/web/lib/twitch-public-commands.ts`, the price prefix in `apps/web/components/pond/commands/model.ts`.
- **Overlay:** `OVERLAY_LINK_PURPOSES`, `overlay-links.ts`, `LEGACY_OVERLAY_PREFIXES` in the middleware.
- **Viewer page:** `publicPages.ts` (including the page list inside `publicPagePath`), `viewer-site.ts`, sign-in (`viewer-oauth.ts`, the callback route's list, `viewerLoginHref` in `viewer-rewards.ts`), `viewer-bar.tsx`, `channel-tabs.ts`, the pond nav and footer, the plain-theme shell, and the short-page rule in `next.config.ts`.
- **Dashboard:** `nav.ts`, and the kinds and icons on the Logs page.

Going live needs Frank's OK each time, a database backup first, and bot and web from the same commit. The feature arrives switched off.

---

## 14. Phase 2, not being built

- **Trading:** new table for open offers, a swap that locks both viewers in a fixed order, and its own command words, since `!accept` belongs to duels.
- **Upgrade bets:** a wrong or unowned ID is refused with a message, never swapped for another frog.
- **Free boxes:** a table of unused boxes. Check-in streaks would need her check-ins switched on first.
