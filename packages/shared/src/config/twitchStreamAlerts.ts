import { z } from 'zod';
import {
  LIGHT_COVERAGES,
  LIGHT_EFFECTS,
  LIGHT_EFFECTS_DEFAULT,
  RAID_PARTY,
  RAID_PARTY_ALERT_MODES,
  RAID_PARTY_ITEM_ANIMATIONS,
  RAID_PARTY_ITEM_LAYERS,
  RAID_PARTY_TRACK_PICKS,
  STREAM_ALERTS_MAX,
  STREAM_ALERTS_PRELOAD_MAX,
  STREAM_ALERT_ALIGNS,
  STREAM_ALERT_ANIMATIONS,
  STREAM_ALERT_BACKDROPS,
  STREAM_ALERT_COLOR,
  STREAM_ALERT_DURATION_MODES,
  STREAM_ALERT_EFFECTS,
  STREAM_ALERT_EFFECT_COLORS_MAX,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_FONTS,
  STREAM_ALERT_ID,
  STREAM_ALERT_IDLE_ANIMATIONS,
  STREAM_ALERT_LAYOUTS,
  STREAM_ALERT_MESSAGE_MAX,
  STREAM_ALERT_METRICS,
  STREAM_ALERT_NAME_MAX,
  STREAM_ALERT_OUTLINES,
  STREAM_ALERT_SECONDS,
  STREAM_ALERT_TARGET_MAX,
  STREAM_ALERT_TITLE_MAX,
  STREAM_GOAL_MODES,
  STREAM_GOAL_SCOPES,
  STREAM_GOAL_SUB_UNITS,
  STROBE_DEFAULT_HZ,
  STROBE_MAX_HZ,
  STROBE_MAX_INTENSITY,
  STROBE_MIN_HZ,
  TWITCH_GOAL_TYPES,
  readStreamAlertEventShape,
  streamAlertSoundPath,
  streamAlertVisualPath,
  streamAlertsAfter,
  streamAlertsSettingsVersion,
  type StreamAlertEvent,
} from '../twitchStreamAlerts';

/**
 * Stream Alerts: goal alerts, per-event alerts and the Raid Party, stored as
 * the `streamAlerts` section of the Twitch Chat settings and edited on the
 * dashboard's Stream Alerts page. Constants and pure helpers are in
 * ../twitchStreamAlerts; this file holds the zod schemas and what needs them
 * (the event reader and the overlay's settings).
 *
 * Every field has a default, so `{}` parses and settings saved before this
 * section existed still load. Alerts start empty and the party starts off.
 */

// ── Small pieces ────────────────────────────────────────────────────────────

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const pct = (fallback: number) => int(0, 100).default(fallback);
const percent = (min: number, max: number, fallback: number) =>
  z.number().min(min).max(max).default(fallback);

/** "#RRGGBB", stored in upper case. */
const color = (fallback: string) =>
  z
    .string()
    .trim()
    .regex(STREAM_ALERT_COLOR, 'Pick a colour like #9147FF.')
    .transform((value) => value.toUpperCase())
    .default(fallback);

const idSchema = z.string().regex(STREAM_ALERT_ID, 'That id isn’t valid.');

/** A pasted address is stored as its /media/ path; a blank one as null. */
const toPath = (normalise: (value: string) => string | null) => (value: unknown) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return normalise(trimmed) ?? trimmed;
};

const VISUAL_MESSAGE = 'Upload the picture or video here.';
const SOUND_MESSAGE = 'Upload the sound here.';

/** A picture or WebM uploaded here, or null. */
const visualUrl = z.preprocess(
  toPath(streamAlertVisualPath),
  z
    .string()
    .refine((value) => streamAlertVisualPath(value) === value, VISUAL_MESSAGE)
    .nullable(),
);
/** A picture or WebM uploaded here (required). */
const requiredVisualUrl = z.preprocess(
  toPath(streamAlertVisualPath),
  z
    .string({ invalid_type_error: VISUAL_MESSAGE, required_error: VISUAL_MESSAGE })
    .refine((value) => streamAlertVisualPath(value) === value, VISUAL_MESSAGE),
);
/** A sound uploaded here, or null (the built-in chime). */
const soundUrl = z.preprocess(
  toPath(streamAlertSoundPath),
  z
    .string()
    .refine((value) => streamAlertSoundPath(value) === value, SOUND_MESSAGE)
    .nullable(),
);
const MUSIC_MESSAGE = 'Upload the music here.';
/** A music file uploaded here (required). */
const musicUrl = z.preprocess(
  toPath(streamAlertSoundPath),
  z
    .string({ invalid_type_error: MUSIC_MESSAGE, required_error: MUSIC_MESSAGE })
    .refine((value) => streamAlertSoundPath(value) === value, MUSIC_MESSAGE),
);

// ── Design (one design used by every alert) ─────────────────────────────────

/** Text style, shared by alerts and the party's text. */
const textStyleShape = (size: number) => ({
  font: z.enum(STREAM_ALERT_FONTS).default('fredoka'),
  /** Pixels at 1080p (the overlay scales with the canvas). */
  size: int(12, 160).default(size),
  color: color('#FFFFFF'),
  /** Variables' values are shown in this colour. */
  highlight: color('#A6F28B'),
  weight: z.union([z.literal(400), z.literal(600), z.literal(800)]).default(800),
  outline: z.enum(STREAM_ALERT_OUTLINES).default('thin'),
  outlineColor: color('#000000'),
  shadow: z.boolean().default(true),
  align: z.enum(STREAM_ALERT_ALIGNS).default('center'),
  uppercase: z.boolean().default(false),
});

/** Where on the 1920×1080 canvas: x, y are the centre in %, width is % of the canvas width. */
const positionSchema = (x: number, y: number, width: number) =>
  z
    .object({
      x: percent(0, 100, x),
      y: percent(0, 100, y),
      width: percent(5, 100, width),
      rotate: z.number().min(-30).max(30).default(0),
    })
    .default({});

const animationSchema = (enter: (typeof STREAM_ALERT_ANIMATIONS)[number]) =>
  z
    .object({
      in: z.enum(STREAM_ALERT_ANIMATIONS).default(enter),
      out: z.enum(STREAM_ALERT_ANIMATIONS).default('fade'),
      inMs: int(100, 3000).default(500),
      outMs: int(100, 3000).default(400),
      idle: z.enum(STREAM_ALERT_IDLE_ANIMATIONS).default('none'),
    })
    .default({});

export const streamAlertDesignSchema = z
  .object({
    layout: z.enum(STREAM_ALERT_LAYOUTS).default('stack-image-top'),
    position: positionSchema(50, 50, 40),
    media: z
      .object({
        /** Picture, GIF or transparent WebM; null shows none. */
        url: visualUrl.default(null),
        scale: int(10, 200).default(100),
        /** Play the video's own sound. */
        videoSound: z.boolean().default(true),
        loop: z.boolean().default(false),
      })
      .default({}),
    sound: z
      .object({
        /** null plays the built-in chime. */
        url: soundUrl.default(null),
        volume: pct(70),
        delayMs: int(0, 5000).default(0),
      })
      .default({}),
    duration: z
      .object({
        mode: z.enum(STREAM_ALERT_DURATION_MODES).default('fixed'),
        seconds: int(STREAM_ALERT_SECONDS.min, STREAM_ALERT_SECONDS.max).default(
          STREAM_ALERT_SECONDS.default,
        ),
      })
      .default({}),
    text: z
      .object({
        title: z.string().max(STREAM_ALERT_TITLE_MAX).default('Thank you!'),
        message: z.string().max(STREAM_ALERT_MESSAGE_MAX).default(''),
        ...textStyleShape(56),
      })
      .default({}),
    backdrop: z
      .object({
        style: z.enum(STREAM_ALERT_BACKDROPS).default('card'),
        color: color('#9147FF'),
        opacity: pct(85),
        radius: int(0, 48).default(24),
      })
      .default({}),
    animation: animationSchema('pop'),
    extras: z
      .object({
        effect: z.enum(STREAM_ALERT_EFFECTS).default('none'),
        effectColors: z
          .array(z.string().trim().regex(STREAM_ALERT_COLOR, 'Pick a colour like #9147FF.'))
          .max(STREAM_ALERT_EFFECT_COLORS_MAX)
          .transform((colors) => colors.map((value) => value.toUpperCase()))
          .default([]),
      })
      .default({}),
  })
  .default({});
export type StreamAlertDesign = z.infer<typeof streamAlertDesignSchema>;
export type StreamAlertDesignInput = z.input<typeof streamAlertDesignSchema>;

// ── Triggers ────────────────────────────────────────────────────────────────

const goalTriggerSchema = z.object({
  type: z.literal('goal'),
  metric: z.enum(STREAM_ALERT_METRICS).default('followers'),
  scope: z.enum(STREAM_GOAL_SCOPES).default('stream'),
  /** Where a "since" goal starts counting (ISO date); null for other scopes. */
  since: z.string().datetime({ offset: true }).nullable().default(null),
  mode: z.enum(STREAM_GOAL_MODES).default('once'),
  target: int(1, STREAM_ALERT_TARGET_MAX),
  /** Subs only: count resubs. */
  countResubs: z.boolean().default(true),
  /** Subs only: count gift subs (one per recipient). */
  giftsCount: z.boolean().default(true),
  /** Subs only: one per sub, or Twitch's sub points. */
  subUnit: z.enum(STREAM_GOAL_SUB_UNITS).default('count'),
});

const twitchGoalTriggerSchema = z.object({
  type: z.literal('twitch-goal'),
  goalTypes: z
    .array(z.enum(TWITCH_GOAL_TYPES))
    .min(1, 'Pick at least one kind of Twitch goal.')
    .max(TWITCH_GOAL_TYPES.length)
    .transform((types) => [...new Set(types)]),
});

const eventTriggerSchema = z.object({
  type: z.literal('event'),
  event: z.enum(STREAM_ALERT_EVENTS),
  /** The amount it needs: bits, gift-bomb size, raid viewers or sub months (0 = any). */
  min: int(0, STREAM_ALERT_TARGET_MAX).default(0),
});

export const streamAlertTriggerSchema = z.discriminatedUnion('type', [
  goalTriggerSchema,
  twitchGoalTriggerSchema,
  eventTriggerSchema,
]);
export type StreamAlertTrigger = z.infer<typeof streamAlertTriggerSchema>;
export type StreamAlertGoalTrigger = z.infer<typeof goalTriggerSchema>;
export type StreamAlertTwitchGoalTrigger = z.infer<typeof twitchGoalTriggerSchema>;
export type StreamAlertEventTrigger = z.infer<typeof eventTriggerSchema>;

export const streamAlertSchema = z.object({
  id: idSchema,
  name: z
    .string()
    .trim()
    .min(1, 'Give the alert a name.')
    .max(STREAM_ALERT_NAME_MAX, `Keep the name to ${STREAM_ALERT_NAME_MAX} characters.`),
  enabled: z.boolean().default(true),
  trigger: streamAlertTriggerSchema,
  design: streamAlertDesignSchema,
});
export type StreamAlert = z.infer<typeof streamAlertSchema>;
export type StreamAlertInput = z.input<typeof streamAlertSchema>;

// ── Raid Party ──────────────────────────────────────────────────────────────

export const raidPartyTrackSchema = z.object({
  url: musicUrl,
  volume: pct(80),
  /** Seconds into the track to start. */
  startAt: int(0, RAID_PARTY.startAtMax).default(0),
  loop: z.boolean().default(true),
});
export type RaidPartyTrack = z.infer<typeof raidPartyTrackSchema>;

export const raidPartyItemSchema = z.object({
  id: idSchema,
  url: requiredVisualUrl,
  x: percent(0, 100, 50),
  y: percent(0, 100, 50),
  /** % of the canvas width. */
  width: percent(2, 100, 20),
  layer: z.enum(RAID_PARTY_ITEM_LAYERS).default('front'),
  animation: z.enum(RAID_PARTY_ITEM_ANIMATIONS).default('bounce'),
  speed: int(1, 10).default(5),
  opacity: pct(100),
  delayMs: int(0, 10_000).default(0),
});
export type RaidPartyItem = z.infer<typeof raidPartyItemSchema>;

export const raidPartyLightsSchema = z
  .object({
    effects: z
      .array(z.enum(LIGHT_EFFECTS))
      .max(LIGHT_EFFECTS.length)
      .transform((effects) => [...new Set(effects)])
      .default([...LIGHT_EFFECTS_DEFAULT]),
    /** "rainbow", or 2 to 8 colours. */
    palette: z
      .union([
        z.literal('rainbow'),
        z
          .array(z.string().trim().regex(STREAM_ALERT_COLOR, 'Pick a colour like #9147FF.'))
          .min(2, 'Pick at least two colours.')
          .max(8, 'Pick up to eight colours.')
          .transform((colors) => colors.map((value) => value.toUpperCase())),
      ])
      .default('rainbow'),
    speed: int(1, 10).default(5),
    /** 100 % maps to LIGHT_MAX_OPACITY, so the stream stays visible. */
    intensity: pct(70),
    coverage: z.enum(LIGHT_COVERAGES).default('edges'),
    strobe: z
      .object({
        enabled: z.boolean().default(false),
        hz: z
          .number()
          .min(STROBE_MIN_HZ, `Strobe is at least ${STROBE_MIN_HZ} flashes a second.`)
          .max(STROBE_MAX_HZ, 'Strobe is limited to 3 flashes a second.')
          .default(STROBE_DEFAULT_HZ),
        color: color('#FFFFFF'),
        intensity: int(0, STROBE_MAX_INTENSITY).default(40),
      })
      .default({}),
  })
  // The strobe chip and the strobe switch are one setting: the switch wins.
  .transform((lights) => ({
    ...lights,
    effects: [
      ...lights.effects.filter((effect) => effect !== 'strobe'),
      ...(lights.strobe.enabled ? (['strobe'] as const) : []),
    ],
  }));
export type RaidPartyLights = z.infer<typeof raidPartyLightsSchema>;

export const raidPartySchema = z
  .object({
    enabled: z.boolean().default(false),
    minViewers: int(1, RAID_PARTY.minViewersMax).default(RAID_PARTY.minViewersDefault),
    cooldownSeconds: int(RAID_PARTY.cooldownMin, RAID_PARTY.cooldownMax).default(
      RAID_PARTY.cooldownDefault,
    ),
    durationSeconds: int(RAID_PARTY.secondsMin, RAID_PARTY.secondsMax).default(
      RAID_PARTY.secondsDefault,
    ),
    /** Run until the track ends (still at most secondsMax). */
    endWithTrack: z.boolean().default(false),
    alertsDuringParty: z.enum(RAID_PARTY_ALERT_MODES).default('wait'),
    /** Music drops while an alert's sound plays. */
    duckMusic: z.boolean().default(true),
    music: z
      .object({
        tracks: z
          .array(raidPartyTrackSchema)
          .max(RAID_PARTY.tracksMax, `Up to ${RAID_PARTY.tracksMax} tracks.`)
          .default([]),
        pick: z.enum(RAID_PARTY_TRACK_PICKS).default('first'),
        fadeInMs: int(0, RAID_PARTY.fadeMsMax).default(1500),
        fadeOutMs: int(0, RAID_PARTY.fadeMsMax).default(2000),
      })
      .default({}),
    items: z
      .array(raidPartyItemSchema)
      .max(RAID_PARTY.itemsMax, `Up to ${RAID_PARTY.itemsMax} pictures.`)
      .default([]),
    /** The most frogs that dance along the bottom while the party has no pictures of its own. */
    frogs: int(0, RAID_PARTY.frogsMax).default(RAID_PARTY.frogsDefault),
    text: z
      .object({
        title: z
          .string()
          .max(STREAM_ALERT_TITLE_MAX)
          .default('$(raider) is raiding with $(viewers) viewers!'),
        subtitle: z.string().max(STREAM_ALERT_MESSAGE_MAX).default('Welcome, raiders!'),
        ...textStyleShape(72),
        position: positionSchema(50, 22, 80),
        animation: animationSchema('drop'),
        showAvatar: z.boolean().default(true),
        avatarRing: color('#A6F28B'),
      })
      .default({}),
    lights: raidPartyLightsSchema.default({}),
  })
  .superRefine((party, ctx) => {
    const ids = new Set<string>();
    party.items.forEach((item, index) => {
      if (ids.has(item.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', index, 'id'],
          message: 'Two pictures have the same id. Remove one and add it again.',
        });
      }
      ids.add(item.id);
    });
  });
export type RaidPartyConfig = z.infer<typeof raidPartySchema>;
export type RaidPartyInput = z.input<typeof raidPartySchema>;

// ── The section ─────────────────────────────────────────────────────────────

export const streamAlertsGeneralSchema = z
  .object({
    /** Applied on top of each sound's and track's own volume. */
    masterVolume: pct(80),
    /** Pause between two alerts. */
    gapMs: int(0, 3000).default(600),
  })
  .default({});
export type StreamAlertsGeneral = z.infer<typeof streamAlertsGeneralSchema>;

export const twitchStreamAlertsSchema = z
  .object({
    /** Master switch (the module's own switch still wins). */
    enabled: z.boolean().default(true),
    general: streamAlertsGeneralSchema,
    alerts: z
      .array(streamAlertSchema)
      .max(STREAM_ALERTS_MAX, `Up to ${STREAM_ALERTS_MAX} alerts.`)
      .default([]),
    raidParty: raidPartySchema.default({}),
  })
  .superRefine((section, ctx) => {
    const ids = new Set<string>();
    section.alerts.forEach((alert, index) => {
      if (ids.has(alert.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['alerts', index, 'id'],
          message: 'Two alerts have the same id. Remove one and add it again.',
        });
      }
      ids.add(alert.id);
      const trigger = alert.trigger;
      if (trigger.type !== 'goal') return;
      if (trigger.metric === 'bits' && trigger.scope === 'total') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['alerts', index, 'trigger', 'scope'],
          message: 'Twitch has no all-time bits total. Use This stream or Since.',
        });
      }
      if (trigger.scope === 'since' && !trigger.since) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['alerts', index, 'trigger', 'since'],
          message: 'Pick when this goal starts counting.',
        });
      }
    });
  })
  .default({});
export type TwitchStreamAlerts = z.infer<typeof twitchStreamAlertsSchema>;
export type TwitchStreamAlertsInput = z.input<typeof twitchStreamAlertsSchema>;

// ── Events read back from Redis ─────────────────────────────────────────────

/**
 * An event read back from Redis, checked again on the way out so the overlay
 * can play it as is, or null. Only a test may carry its own design or party,
 * and a test whose design or party doesn't parse is dropped.
 */
export function readStreamAlertEvent(value: unknown): StreamAlertEvent | null {
  const event = readStreamAlertEventShape(value);
  if (!event || event.type === 'control' || event.source !== 'test') return event;
  const raw = value as Record<string, unknown>;
  if (event.type === 'alert' && raw.design !== undefined) {
    const design = streamAlertDesignSchema.safeParse(raw.design);
    return design.success ? { ...event, design: design.data } : null;
  }
  if (event.type === 'party' && raw.party !== undefined) {
    const party = raidPartySchema.safeParse(raw.party);
    return party.success ? { ...event, party: party.data } : null;
  }
  return event;
}

/** The fresh events after `after`, fully checked (streamAlertsAfter with readStreamAlertEvent). */
export function readStreamAlertEvents(
  raw: readonly string[],
  after: number,
  now = Date.now(),
): StreamAlertEvent[] {
  return streamAlertsAfter(raw, after, now, readStreamAlertEvent);
}

// ── What the overlay is sent ────────────────────────────────────────────────

/** The settings the overlay plays with (sent only when their version changes). */
export interface StreamAlertsOverlaySettings {
  /** The module's switch and the section's master switch together. */
  enabled: boolean;
  general: StreamAlertsGeneral;
  /** Switched-on alerts only. */
  alerts: Pick<StreamAlert, 'id' | 'trigger' | 'design'>[];
  raidParty: RaidPartyConfig;
  /** Uploaded files to preload, the party's first (at most STREAM_ALERTS_PRELOAD_MAX). */
  media: string[];
}

/** Every uploaded file the section uses, the party's first, without repeats. */
export function streamAlertsMediaPaths(
  section: TwitchStreamAlerts,
  max = STREAM_ALERTS_PRELOAD_MAX,
): string[] {
  const paths: string[] = [];
  const add = (path: string | null | undefined) => {
    if (path && paths.length < max && !paths.includes(path)) paths.push(path);
  };
  if (section.raidParty.enabled) {
    for (const track of section.raidParty.music.tracks) add(track.url);
    for (const item of section.raidParty.items) add(item.url);
  }
  for (const alert of section.alerts) {
    if (!alert.enabled) continue;
    add(alert.design.media.url);
    add(alert.design.sound.url);
  }
  return paths;
}

export function streamAlertsOverlaySettings(
  section: TwitchStreamAlerts,
  moduleEnabled: boolean,
): StreamAlertsOverlaySettings {
  return {
    enabled: moduleEnabled && section.enabled,
    general: section.general,
    alerts: section.alerts
      .filter((alert) => alert.enabled)
      .map((alert) => ({ id: alert.id, trigger: alert.trigger, design: alert.design })),
    raidParty: section.raidParty,
    media: streamAlertsMediaPaths(section),
  };
}

/** The overlay settings and their version together (the poll API's "version"). */
export function streamAlertsOverlayState(
  section: TwitchStreamAlerts,
  moduleEnabled: boolean,
): { settings: StreamAlertsOverlaySettings; version: string } {
  const settings = streamAlertsOverlaySettings(section, moduleEnabled);
  return { settings, version: streamAlertsSettingsVersion(settings) };
}
