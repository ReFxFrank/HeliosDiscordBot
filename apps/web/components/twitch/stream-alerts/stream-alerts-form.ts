import {
  LIGHT_PALETTES,
  RAID_PARTY,
  STREAM_ALERTS_MAX,
  STREAM_ALERT_COLOR,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_EVENT_AMOUNTS,
  STREAM_ALERT_EVENT_LABELS,
  STREAM_ALERT_METRIC_LABELS,
  STREAM_ALERT_NAME_MAX,
  STREAM_ALERT_SECONDS,
  STREAM_ALERT_TARGET_MAX,
  STREAM_ALERT_VARS_BY_KIND,
  STROBE_MAX_HZ,
  STROBE_MAX_INTENSITY,
  STROBE_MIN_HZ,
  TWITCH_GOAL_TYPES,
  TWITCH_GOAL_TYPE_LABELS,
  formatStreamAlertNumber,
  isSaturatedRed,
  nextMilestone,
  streamAlertDesignSchema,
  streamAlertSchema,
  streamAlertSoundPath,
  streamAlertVisualPath,
  twitchGoalMetric,
  type LightEffect,
  type LightPaletteName,
  type RaidPartyConfig,
  type RaidPartyItem,
  type RaidPartyTrack,
  type StreamAlert,
  type StreamAlertDesign,
  type StreamAlertDesignInput,
  type StreamAlertEventName,
  type StreamAlertMetric,
  type StreamAlertTrigger,
  type StreamAlertVarName,
  type StreamAlertVars,
  type TwitchGoalType,
  type TwitchStreamAlerts,
} from '@refx/shared';

/**
 * Pure helpers for the Stream Alerts page: new, copied and moved alerts,
 * design presets, summaries, sample values for the preview, the 9-point snap
 * and drag maths, tidying before saving, and readable problems.
 */

export type StreamAlerts = TwitchStreamAlerts;
export type { StreamAlert, StreamAlertDesign, RaidPartyConfig };

/** The three kinds of alert, by their trigger. */
export type AlertKind = StreamAlertTrigger['type'];

/** Which tab an alert is listed under. */
export function alertTab(alert: Pick<StreamAlert, 'trigger'>): 'goals' | 'events' {
  return alert.trigger.type === 'event' ? 'events' : 'goals';
}

// ── Design presets ──────────────────────────────────────────────────────────

export const DESIGN_PRESETS = [
  {
    id: 'pond-card',
    label: 'Pond Card',
    description: 'A cream sticker card with a frog on top.',
    design: {
      backdrop: { style: 'card', color: '#1D7A4B', opacity: 90, radius: 24 },
      text: { font: 'fredoka', size: 56, color: '#FFFFFF', highlight: '#A6F28B', weight: 800 },
      animation: { in: 'pop', out: 'fade', idle: 'float' },
    },
  },
  {
    id: 'big-gif',
    label: 'Big GIF',
    description: 'A large picture with bold text under it.',
    design: {
      layout: 'stack-image-top',
      position: { x: 50, y: 45, width: 50 },
      media: { scale: 160 },
      backdrop: { style: 'none' },
      text: { size: 64, outline: 'thick', shadow: true },
      animation: { in: 'zoom', out: 'fade' },
    },
  },
  {
    id: 'lower-third',
    label: 'Lower Third',
    description: 'A slim bar along the bottom of the screen.',
    design: {
      layout: 'side-image-left',
      position: { x: 30, y: 86, width: 46 },
      media: { scale: 60 },
      backdrop: { style: 'pill', color: '#16171A', opacity: 85, radius: 48 },
      text: { size: 38, align: 'left', outline: 'none', highlight: '#5FCF86' },
      animation: { in: 'slide-left', out: 'slide-left', inMs: 450, outMs: 400 },
    },
  },
  {
    id: 'confetti-blast',
    label: 'Confetti Blast',
    description: 'A glass card with confetti bursting round it.',
    design: {
      backdrop: { style: 'glass', color: '#FFFFFF', opacity: 25, radius: 32 },
      text: { size: 60, outline: 'thick' },
      animation: { in: 'bounce', out: 'zoom', idle: 'pulse' },
      extras: { effect: 'confetti', effectColors: ['#FF2BD6', '#00F0FF', '#FFE14D', '#A6F28B'] },
    },
  },
  {
    id: 'arcade',
    label: 'Arcade',
    description: 'Pixel text on a black box, like an old arcade game.',
    design: {
      backdrop: { style: 'card', color: '#000000', opacity: 85, radius: 0 },
      text: {
        font: 'press-start-2p',
        size: 30,
        color: '#39FF14',
        highlight: '#FF2BD6',
        weight: 400,
        outline: 'none',
        uppercase: true,
      },
      animation: { in: 'flip', out: 'fade', idle: 'pulse' },
    },
  },
] as const satisfies readonly {
  id: string;
  label: string;
  description: string;
  design: StreamAlertDesignInput;
}[];
export type DesignPresetId = (typeof DESIGN_PRESETS)[number]['id'];

/**
 * A preset's look. With `keep`, the picture, sound, words and duration of that
 * design stay, so picking a preset only changes how the alert looks.
 */
export function presetDesign(id: DesignPresetId, keep?: StreamAlertDesign): StreamAlertDesign {
  const preset = DESIGN_PRESETS.find((entry) => entry.id === id) ?? DESIGN_PRESETS[0];
  const design = streamAlertDesignSchema.parse(preset.design);
  if (!keep) return design;
  return {
    ...design,
    media: {
      ...design.media,
      url: keep.media.url,
      videoSound: keep.media.videoSound,
      loop: keep.media.loop,
    },
    sound: keep.sound,
    duration: keep.duration,
    text: { ...design.text, title: keep.text.title, message: keep.text.message },
  };
}

// ── New, copied and moved alerts ────────────────────────────────────────────

/** The words a new alert starts with, per kind of alert. */
const STARTER_TEXT: Record<'goal' | 'twitch-goal' | StreamAlertEventName, [string, string]> = {
  goal: ['Goal reached!', 'We hit $(target) $(metric)!'],
  'twitch-goal': ['$(goal)', 'Goal reached: $(count) / $(target)'],
  follow: ['$(name) followed!', 'Welcome to the pond.'],
  sub: ['$(name) subscribed!', 'Thank you for the $(tier) sub!'],
  resub: ['$(name) resubscribed!', '$(months) months in the pond!'],
  giftsub: ['$(name) gifted a sub!', 'Enjoy, $(recipient)!'],
  giftbomb: ['$(name) gifted $(amount) subs!', 'Thank you so much!'],
  bits: ['$(name) cheered $(amount) bits!', 'Thank you!'],
  raid: ['$(raider) is raiding!', 'Welcome, $(viewers) raiders!'],
};

/** A new goal's name for each metric (shown on stream wherever $(goal) is used). */
export const GOAL_DEFAULT_NAMES: Record<StreamAlertMetric, string> = {
  followers: 'Follower goal',
  subs: 'Sub goal',
  bits: 'Bits goal',
};

/**
 * The alert's name after its trigger changes: a goal still called by the
 * default name of its old metric takes the new metric's, so a goal switched
 * to subs doesn't say "Follower goal" on stream. A name she typed stays.
 */
export function nameForTrigger(
  name: string,
  before: StreamAlertTrigger,
  after: StreamAlertTrigger,
): string {
  if (before.type !== 'goal' || after.type !== 'goal' || before.metric === after.metric) {
    return name;
  }
  return name.trim() === GOAL_DEFAULT_NAMES[before.metric]
    ? GOAL_DEFAULT_NAMES[after.metric]
    : name;
}

/** The hint under an alert's name: goal names show on stream through $(goal). */
export function alertNameHint(trigger: Pick<StreamAlertTrigger, 'type'>): string {
  if (trigger.type === 'goal') return 'Shown on stream wherever you use $(goal).';
  if (trigger.type === 'twitch-goal') {
    return 'Shown on stream for $(goal) when the Twitch goal has no description.';
  }
  return 'Only you see it.';
}

/** A new alert to fill in: a follower goal, all Twitch goals, or a follow alert. */
export function blankAlert(
  kind: AlertKind,
  id: string,
  event: StreamAlertEventName = 'follow',
): StreamAlert {
  const trigger =
    kind === 'goal'
      ? { type: 'goal' as const, metric: 'followers' as const, target: 50 }
      : kind === 'twitch-goal'
        ? { type: 'twitch-goal' as const, goalTypes: [...TWITCH_GOAL_TYPES] }
        : { type: 'event' as const, event, min: 0 };
  const [title, message] = STARTER_TEXT[kind === 'event' ? event : kind];
  const name =
    kind === 'goal'
      ? GOAL_DEFAULT_NAMES.followers
      : kind === 'twitch-goal'
        ? 'Twitch goal reached'
        : `${STREAM_ALERT_EVENT_LABELS[event]} alert`;
  return streamAlertSchema.parse({
    id,
    name,
    enabled: true,
    trigger,
    design: {
      ...DESIGN_PRESETS[0].design,
      text: { ...DESIGN_PRESETS[0].design.text, title, message },
    },
  });
}

/** A copy with a new id and "(copy)" on the name, kept within the name limit. */
export function duplicateAlert(alert: StreamAlert, id: string): StreamAlert {
  const suffix = ' (copy)';
  const room = STREAM_ALERT_NAME_MAX - suffix.length;
  const base = Array.from(alert.name.trim());
  const name =
    (base.length > room ? base.slice(0, room).join('').trimEnd() : base.join('')) + suffix;
  return structuredClone({ ...alert, id, name });
}

/** Move the item at `index` one place up (-1) or down (+1); unchanged at the ends. */
export function moveAlert<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** The list an alert is shown in: goals, Twitch goals, or one event's alerts. */
export function alertGroup(alert: Pick<StreamAlert, 'trigger'>): string {
  return alert.trigger.type === 'event' ? `event:${alert.trigger.event}` : alert.trigger.type;
}

/**
 * Move an alert past its neighbour in the same list (-1 up, +1 down), so the
 * arrows work on what the streamer sees. Unchanged at the ends of that list.
 */
export function moveAlertInGroup(
  alerts: readonly StreamAlert[],
  id: string,
  by: -1 | 1,
): StreamAlert[] {
  const index = alerts.findIndex((alert) => alert.id === id);
  const alert = alerts[index];
  if (!alert) return [...alerts];
  const group = alertGroup(alert);
  let other = index + by;
  while (other >= 0 && other < alerts.length && alertGroup(alerts[other] as StreamAlert) !== group)
    other += by;
  if (other < 0 || other >= alerts.length) return [...alerts];
  const next = [...alerts];
  next[index] = alerts[other] as StreamAlert;
  next[other] = alert;
  return next;
}

/** Whether another alert can be added. */
export const alertsFull = (section: Pick<StreamAlerts, 'alerts'>): boolean =>
  section.alerts.length >= STREAM_ALERTS_MAX;

// ── Summaries ───────────────────────────────────────────────────────────────

const SCOPE_WORDS = { stream: 'this stream', total: 'all time', since: 'since a date' } as const;

/** "Bits ≥ 500", "Raid ≥ 50 viewers", "Any follow". */
export function eventVariantLabel(trigger: { event: StreamAlertEventName; min: number }): string {
  const label = STREAM_ALERT_EVENT_LABELS[trigger.event];
  const unit = STREAM_ALERT_EVENT_AMOUNTS[trigger.event];
  if (!unit || !Number.isFinite(trigger.min) || trigger.min <= 0)
    return `Any ${label.toLowerCase()}`;
  const amount = formatStreamAlertNumber(trigger.min);
  return trigger.event === 'bits' ? `Bits ≥ ${amount}` : `${label} ≥ ${amount} ${unit}`;
}

/** The kinds of Twitch goal a trigger listens to, in words ("followers, subs"). */
function twitchGoalWords(types: readonly TwitchGoalType[]): string {
  const metrics = new Set<StreamAlertMetric>();
  for (const type of types) {
    const metric = twitchGoalMetric(type);
    if (metric) metrics.add(metric);
  }
  if (metrics.size === 0) return 'none picked';
  if (metrics.size === 3) return 'any goal';
  return [...metrics].map((metric) => STREAM_ALERT_METRIC_LABELS[metric]).join(', ');
}

/** One line under an alert's name: "Every 50 followers · this stream". */
export function triggerSummary(trigger: StreamAlertTrigger): string {
  if (trigger.type === 'goal') {
    const target = Number.isFinite(trigger.target) ? formatStreamAlertNumber(trigger.target) : '?';
    const what = `${target} ${STREAM_ALERT_METRIC_LABELS[trigger.metric]}`;
    const lead = trigger.mode === 'every' ? `Every ${what}` : `At ${what}`;
    return `${lead} · ${SCOPE_WORDS[trigger.scope]}`;
  }
  if (trigger.type === 'twitch-goal') return `Twitch goals: ${twitchGoalWords(trigger.goalTypes)}`;
  return eventVariantLabel(trigger);
}

/** The variables this alert's text can use. */
export function varsForTrigger(trigger: StreamAlertTrigger): readonly StreamAlertVarName[] {
  if (trigger.type === 'event') return STREAM_ALERT_VARS_BY_KIND[trigger.event];
  // $(next) is the next milestone, which only a goal that plays every time has.
  if (trigger.type === 'goal' && trigger.mode !== 'every') {
    return STREAM_ALERT_VARS_BY_KIND.goal.filter((name) => name !== 'next');
  }
  return STREAM_ALERT_VARS_BY_KIND[trigger.type];
}

/** What each variable shows, for the chips' tooltips. */
export const VAR_HINTS: Record<StreamAlertVarName, string> = {
  goal: 'The goal’s name',
  metric: 'followers, subs or bits',
  count: 'The count now',
  target: 'The number reached',
  next: 'The next milestone',
  name: 'The viewer’s name',
  amount: 'How many (bits, gifts…)',
  recipient: 'Who got the gift sub',
  tier: 'Tier 1, 2, 3 or Prime',
  months: 'Months subscribed',
  streak: 'Months in a row',
  message: 'The cheer’s message',
  raider: 'The raiding channel',
  viewers: 'How many raiders',
};

export const SAMPLE_NAME = 'FroggoFan';
export const SAMPLE_VIEWERS = 42;

/** Made-up values for the preview and tests, fitting the trigger. */
export function sampleVars(trigger: StreamAlertTrigger, name = 'Road to 100'): StreamAlertVars {
  if (trigger.type === 'goal') {
    const target = Number.isFinite(trigger.target) && trigger.target > 0 ? trigger.target : 50;
    const next = nextMilestone(target, target, trigger.mode);
    return {
      goal: name,
      metric: STREAM_ALERT_METRIC_LABELS[trigger.metric],
      count: target,
      target,
      ...(next !== null ? { next } : {}),
      name: SAMPLE_NAME,
      amount: 1,
    };
  }
  if (trigger.type === 'twitch-goal') {
    const metric = trigger.goalTypes.map(twitchGoalMetric).find(Boolean) ?? 'followers';
    return { goal: name, count: 100, target: 100, metric: STREAM_ALERT_METRIC_LABELS[metric] };
  }
  const min = Number.isFinite(trigger.min) ? trigger.min : 0;
  switch (trigger.event) {
    case 'follow':
      return { name: SAMPLE_NAME };
    case 'sub':
      return { name: SAMPLE_NAME, tier: 'Tier 1', months: 1, streak: 1 };
    case 'resub':
      return { name: SAMPLE_NAME, tier: 'Tier 1', months: Math.max(min, 6), streak: 3 };
    case 'giftsub':
      return { name: SAMPLE_NAME, recipient: 'LilyPad', tier: 'Tier 1' };
    case 'giftbomb':
      return { name: SAMPLE_NAME, amount: Math.max(min, 5), tier: 'Tier 1' };
    case 'bits':
      return { name: SAMPLE_NAME, amount: Math.max(min, 100), message: 'Ribbit! Great stream.' };
    case 'raid':
      return { raider: SAMPLE_NAME, name: SAMPLE_NAME, viewers: Math.max(min, SAMPLE_VIEWERS) };
  }
}

/** Event alerts grouped by event, in the event list's order, each group in list order. */
export function groupEventAlerts(
  alerts: readonly StreamAlert[],
): { event: StreamAlertEventName; alerts: StreamAlert[] }[] {
  return STREAM_ALERT_EVENTS.map((event) => ({
    event,
    alerts: alerts.filter(
      (alert) => alert.trigger.type === 'event' && alert.trigger.event === event,
    ),
  })).filter((group) => group.alerts.length > 0);
}

/** Where the streamer keeps her goals, as far as the saved alerts tell. */
export type GoalSource = 'twitch' | 'here' | 'both';
export function goalSourceOf(alerts: readonly Pick<StreamAlert, 'trigger'>[]): GoalSource {
  const twitch = alerts.some((alert) => alert.trigger.type === 'twitch-goal');
  const here = alerts.some((alert) => alert.trigger.type === 'goal');
  if (twitch && here) return 'both';
  return twitch ? 'twitch' : 'here';
}

/** "23 / 50" for a goal's progress, or null when it isn't known. */
export function goalProgressLabel(
  trigger: StreamAlertTrigger,
  count: number | null | undefined,
): string | null {
  if (trigger.type !== 'goal' || typeof count !== 'number' || !Number.isFinite(count)) return null;
  const goal =
    trigger.mode === 'every' ? nextMilestone(count, trigger.target, 'every') : trigger.target;
  if (goal === null || !Number.isFinite(goal)) return formatStreamAlertNumber(count);
  return `${formatStreamAlertNumber(count)} / ${formatStreamAlertNumber(goal)}`;
}

/** The note when a "once" goal's target is already behind the count. */
export function goalPastNote(
  trigger: StreamAlertTrigger,
  count: number | null | undefined,
): string | null {
  if (trigger.type !== 'goal' || trigger.mode !== 'once') return null;
  if (typeof count !== 'number' || !Number.isFinite(count) || !Number.isFinite(trigger.target)) {
    return null;
  }
  return count >= trigger.target
    ? 'Already past this. It fires the next time the count reaches it.'
    : null;
}

// ── Position: 9-point snap and dragging ─────────────────────────────────────

export const SNAP_POINTS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
] as const;
export type SnapPoint = (typeof SNAP_POINTS)[number];

export const SNAP_LABELS: Record<SnapPoint, string> = {
  'top-left': 'Top left',
  top: 'Top middle',
  'top-right': 'Top right',
  left: 'Middle left',
  center: 'Centre',
  right: 'Middle right',
  'bottom-left': 'Bottom left',
  bottom: 'Bottom middle',
  'bottom-right': 'Bottom right',
};

/** Space kept from the canvas edges when snapping, in % of the canvas. */
const SNAP_MARGIN = 3;

const round1 = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The centre for a snap point: the box's edge sits SNAP_MARGIN % from the
 * canvas edge, using its width (and an estimated height in % of the canvas).
 */
export function snapPosition(
  point: SnapPoint,
  width: number,
  heightPct = 20,
): { x: number; y: number } {
  const w = clamp(Number.isFinite(width) ? width : 40, 0, 100);
  const h = clamp(heightPct, 0, 100);
  const left = Math.min(50, w / 2 + SNAP_MARGIN);
  const right = Math.max(50, 100 - w / 2 - SNAP_MARGIN);
  const top = Math.min(50, h / 2 + SNAP_MARGIN);
  const bottom = Math.max(50, 100 - h / 2 - SNAP_MARGIN);
  const x = point.endsWith('left') ? left : point.endsWith('right') ? right : 50;
  const y = point.startsWith('top') ? top : point.startsWith('bottom') ? bottom : 50;
  return { x: round1(x), y: round1(y) };
}

/** The snap point a centre sits on, if any (to light up its button). */
export function snapPointOf(position: { x: number; y: number; width: number }): SnapPoint | null {
  for (const point of SNAP_POINTS) {
    const at = snapPosition(point, position.width);
    if (Math.abs(at.x - position.x) < 0.5 && Math.abs(at.y - position.y) < 0.5) return point;
  }
  return null;
}

/** A centre moved by a drag of (dx, dy) pixels on a canvas of the given size, in % (0-100). */
export function dragPosition(
  start: { x: number; y: number },
  dx: number,
  dy: number,
  canvas: { width: number; height: number },
): { x: number; y: number } {
  if (!(canvas.width > 0) || !(canvas.height > 0)) return { x: start.x, y: start.y };
  return {
    x: round1(clamp(start.x + (dx / canvas.width) * 100, 0, 100)),
    y: round1(clamp(start.y + (dy / canvas.height) * 100, 0, 100)),
  };
}

/** A width from the resize handle: twice the distance from the centre, in % of the canvas. */
export function dragWidth(centerX: number, pointerX: number, min: number, max = 100): number {
  return round1(clamp(Math.abs(pointerX - centerX) * 2, min, max));
}

/** A centre nudged with the arrow keys (1 %, or 5 % with Shift). */
export function nudgePosition(
  start: { x: number; y: number },
  key: string,
  big: boolean,
): { x: number; y: number } | null {
  const step = big ? 5 : 1;
  const by: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const move = by[key];
  if (!move) return null;
  return {
    x: round1(clamp(start.x + move[0], 0, 100)),
    y: round1(clamp(start.y + move[1], 0, 100)),
  };
}

// ── Raid party pieces ───────────────────────────────────────────────────────

export function blankTrack(url: string): RaidPartyTrack {
  return { url, volume: 80, startAt: 0, loop: true };
}

/** A new picture, placed a little apart from the last so they don't stack. */
export function blankPartyItem(id: string, url: string, index = 0): RaidPartyItem {
  const spots = [
    { x: 15, y: 70 },
    { x: 85, y: 70 },
    { x: 15, y: 30 },
    { x: 85, y: 30 },
    { x: 50, y: 75 },
  ];
  const spot = spots[index % spots.length] ?? { x: 50, y: 50 };
  return {
    id,
    url,
    x: spot.x,
    y: spot.y,
    width: 18,
    layer: 'front',
    animation: 'bounce',
    speed: 5,
    opacity: 100,
    delayMs: 0,
  };
}

/** One line under the Raid party switch. */
export function partySummary(party: RaidPartyConfig): string {
  const bits = [
    party.minViewers > 1
      ? `Raids of ${formatStreamAlertNumber(party.minViewers)}+ viewers`
      : 'Any raid',
    party.endWithTrack ? 'until the song ends' : `${party.durationSeconds} seconds`,
    `${party.music.tracks.length} ${party.music.tracks.length === 1 ? 'song' : 'songs'}`,
    `${party.items.length} ${party.items.length === 1 ? 'picture' : 'pictures'}`,
  ];
  return bits.join(' · ');
}

// ── Lights ──────────────────────────────────────────────────────────────────

/** The effect chips (strobe has its own switch and warning). */
export function toggleLightEffect(
  effects: readonly LightEffect[],
  effect: LightEffect,
): LightEffect[] {
  if (effect === 'strobe') return [...effects];
  return effects.includes(effect)
    ? effects.filter((entry) => entry !== effect)
    : [...effects, effect];
}

/** Which preset a palette is (or 'custom'). */
export function paletteName(
  palette: RaidPartyConfig['lights']['palette'],
): LightPaletteName | 'custom' {
  if (palette === 'rainbow') return 'rainbow';
  for (const [name, preset] of Object.entries(LIGHT_PALETTES) as [
    LightPaletteName,
    (typeof LIGHT_PALETTES)[LightPaletteName],
  ][]) {
    if (name === 'rainbow') continue;
    if (
      preset.colors.length === palette.length &&
      preset.colors.every((color, index) => color === palette[index]?.toUpperCase())
    ) {
      return name;
    }
  }
  return 'custom';
}

/** A preset's palette value ("rainbow" stays its own value). */
export function presetPalette(name: LightPaletteName): RaidPartyConfig['lights']['palette'] {
  return name === 'rainbow' ? 'rainbow' : [...LIGHT_PALETTES[name].colors];
}

/** The note shown when the strobe colour is a saturated red (the overlay makes it paler). */
export function strobeRedNote(color: string): string | null {
  return isSaturatedRed(color.trim())
    ? 'Deep red flashes are the riskiest kind, so the overlay makes this colour paler.'
    : null;
}

// ── Tidying and problems ────────────────────────────────────────────────────

/** A /media/ address with the host taken off, or the text as typed (the schema then refuses it). */
const visual = (value: string | null): string | null => {
  const text = value?.trim() ?? '';
  return text ? (streamAlertVisualPath(text) ?? text) : null;
};
const sound = (value: string | null): string | null => {
  const text = value?.trim() ?? '';
  return text ? (streamAlertSoundPath(text) ?? text) : null;
};
const upper = (value: string) => value.trim().toUpperCase();

function prepareDesign(design: StreamAlertDesign): StreamAlertDesign {
  return {
    ...design,
    media: { ...design.media, url: visual(design.media.url) },
    sound: { ...design.sound, url: sound(design.sound.url) },
    text: {
      ...design.text,
      title: design.text.title.trim(),
      message: design.text.message.trim(),
      color: upper(design.text.color),
      highlight: upper(design.text.highlight),
      outlineColor: upper(design.text.outlineColor),
    },
    backdrop: { ...design.backdrop, color: upper(design.backdrop.color) },
    extras: { ...design.extras, effectColors: design.extras.effectColors.map(upper) },
  };
}

function prepareTrigger(trigger: StreamAlertTrigger): StreamAlertTrigger {
  if (trigger.type === 'goal') {
    return { ...trigger, since: trigger.scope === 'since' ? trigger.since : null };
  }
  if (trigger.type === 'twitch-goal') {
    return { ...trigger, goalTypes: [...new Set(trigger.goalTypes)] };
  }
  return trigger;
}

/** Tidy the section before checking and saving: trim, upper-case colours, strip hosts. */
export function prepareStreamAlerts(section: StreamAlerts): StreamAlerts {
  const party = section.raidParty;
  return {
    ...section,
    alerts: section.alerts.map((alert) => ({
      ...alert,
      name: alert.name.trim(),
      trigger: prepareTrigger(alert.trigger),
      design: prepareDesign(alert.design),
    })),
    raidParty: {
      ...party,
      music: {
        ...party.music,
        tracks: party.music.tracks.map((track) => ({ ...track, url: sound(track.url) ?? '' })),
      },
      items: party.items.map((item) => ({ ...item, url: visual(item.url) ?? '' })),
      text: {
        ...party.text,
        title: party.text.title.trim(),
        subtitle: party.text.subtitle.trim(),
        color: upper(party.text.color),
        highlight: upper(party.text.highlight),
        outlineColor: upper(party.text.outlineColor),
        avatarRing: upper(party.text.avatarRing),
      },
      lights: {
        ...party.lights,
        palette: party.lights.palette === 'rainbow' ? 'rainbow' : party.lights.palette.map(upper),
        strobe: { ...party.lights.strobe, color: upper(party.lights.strobe.color) },
      },
    },
  };
}

type NumberCheck = readonly [
  label: string,
  value: number,
  min: number,
  max: number,
  whole?: boolean,
];

/** The first number that is empty, not whole or out of range, as a sentence. */
function numberProblem(checks: readonly NumberCheck[]): string | null {
  for (const [label, value, min, max, whole = true] of checks) {
    const ok =
      Number.isFinite(value) && (!whole || Number.isInteger(value)) && value >= min && value <= max;
    if (!ok) {
      const range = `${formatStreamAlertNumber(min)} to ${formatStreamAlertNumber(max)}`;
      return `${label}: use ${whole ? 'a whole number' : 'a number'} from ${range}.`;
    }
  }
  return null;
}

/** The first colour that isn't "#" and six digits, as a sentence. */
function colorProblem(checks: readonly (readonly [label: string, value: string])[]): string | null {
  for (const [label, value] of checks) {
    if (!STREAM_ALERT_COLOR.test(value.trim()))
      return `${label}: use # and six digits, like #9147FF.`;
  }
  return null;
}

function designProblem(design: StreamAlertDesign, who: string): string | null {
  return (
    numberProblem([
      [`${who}: across`, design.position.x, 0, 100, false],
      [`${who}: down`, design.position.y, 0, 100, false],
      [`${who}: width`, design.position.width, 5, 100, false],
      [`${who}: tilt`, design.position.rotate, -30, 30, false],
      [`${who}: picture size`, design.media.scale, 10, 200],
      [`${who}: sound volume`, design.sound.volume, 0, 100],
      [`${who}: sound delay`, design.sound.delayMs, 0, 5000],
      [
        `${who}: seconds on screen`,
        design.duration.seconds,
        STREAM_ALERT_SECONDS.min,
        STREAM_ALERT_SECONDS.max,
      ],
      [`${who}: text size`, design.text.size, 12, 160],
      [`${who}: background opacity`, design.backdrop.opacity, 0, 100],
      [`${who}: corner rounding`, design.backdrop.radius, 0, 48],
      [`${who}: entrance time`, design.animation.inMs, 100, 3000],
      [`${who}: exit time`, design.animation.outMs, 100, 3000],
    ]) ??
    colorProblem([
      [`${who}: text colour`, design.text.color],
      [`${who}: highlight colour`, design.text.highlight],
      [`${who}: outline colour`, design.text.outlineColor],
      [`${who}: background colour`, design.backdrop.color],
      ...design.extras.effectColors.map((color) => [`${who}: effect colour`, color] as const),
    ]) ??
    (design.media.url && streamAlertVisualPath(design.media.url) !== design.media.url
      ? `${who}: upload the picture or video here. Links to other sites can’t be shown in OBS.`
      : null) ??
    (design.sound.url && streamAlertSoundPath(design.sound.url) !== design.sound.url
      ? `${who}: upload the sound here. Links to other sites can’t be played in OBS.`
      : null) ??
    (design.layout === 'image-only' && !design.media.url
      ? `${who} shows only a picture, so it needs one. Upload it, or pick another layout.`
      : null)
  );
}

function partyProblem(party: RaidPartyConfig): string | null {
  const lights = party.lights;
  return (
    numberProblem([
      ['Raid party: smallest raid', party.minViewers, 1, RAID_PARTY.minViewersMax],
      [
        'Raid party: cooldown',
        party.cooldownSeconds,
        RAID_PARTY.cooldownMin,
        RAID_PARTY.cooldownMax,
      ],
      ['Raid party: seconds', party.durationSeconds, RAID_PARTY.secondsMin, RAID_PARTY.secondsMax],
      ['Raid party: music fade in', party.music.fadeInMs, 0, RAID_PARTY.fadeMsMax],
      ['Raid party: music fade out', party.music.fadeOutMs, 0, RAID_PARTY.fadeMsMax],
      ['Raid party: text size', party.text.size, 12, 160],
      ['Raid party: text across', party.text.position.x, 0, 100, false],
      ['Raid party: text down', party.text.position.y, 0, 100, false],
      ['Raid party: text width', party.text.position.width, 5, 100, false],
      ['Raid party: entrance time', party.text.animation.inMs, 100, 3000],
      ['Raid party: exit time', party.text.animation.outMs, 100, 3000],
      ['Raid party: lights speed', lights.speed, 1, 10],
      ['Raid party: lights strength', lights.intensity, 0, 100],
      [
        'Raid party: strobe flashes a second',
        lights.strobe.hz,
        STROBE_MIN_HZ,
        STROBE_MAX_HZ,
        false,
      ],
      ['Raid party: strobe strength', lights.strobe.intensity, 0, STROBE_MAX_INTENSITY],
      ...party.music.tracks.flatMap((track, index): NumberCheck[] => [
        [`Raid party: song ${index + 1} volume`, track.volume, 0, 100],
        [`Raid party: song ${index + 1} start`, track.startAt, 0, RAID_PARTY.startAtMax],
      ]),
      ...party.items.flatMap((item, index): NumberCheck[] => [
        [`Raid party: picture ${index + 1} across`, item.x, 0, 100, false],
        [`Raid party: picture ${index + 1} down`, item.y, 0, 100, false],
        [`Raid party: picture ${index + 1} width`, item.width, 2, 100, false],
        [`Raid party: picture ${index + 1} speed`, item.speed, 1, 10],
        [`Raid party: picture ${index + 1} opacity`, item.opacity, 0, 100],
        [`Raid party: picture ${index + 1} delay`, item.delayMs, 0, 10_000],
      ]),
    ]) ??
    colorProblem([
      ['Raid party: text colour', party.text.color],
      ['Raid party: highlight colour', party.text.highlight],
      ['Raid party: outline colour', party.text.outlineColor],
      ['Raid party: avatar ring colour', party.text.avatarRing],
      ['Raid party: strobe colour', lights.strobe.color],
      ...(lights.palette === 'rainbow'
        ? []
        : lights.palette.map((color) => ['Raid party: light colour', color] as const)),
    ]) ??
    (lights.palette !== 'rainbow' && (lights.palette.length < 2 || lights.palette.length > 8)
      ? 'Raid party: pick 2 to 8 light colours, or Rainbow.'
      : null) ??
    (party.music.tracks.length > RAID_PARTY.tracksMax
      ? `Raid party: up to ${RAID_PARTY.tracksMax} songs.`
      : null) ??
    (party.items.length > RAID_PARTY.itemsMax
      ? `Raid party: up to ${RAID_PARTY.itemsMax} pictures.`
      : null) ??
    (party.music.tracks.some((track) => streamAlertSoundPath(track.url) !== track.url)
      ? 'Raid party: upload every song here, or remove the empty one.'
      : null) ??
    (party.items.some((item) => streamAlertVisualPath(item.url) !== item.url)
      ? 'Raid party: upload every picture here, or remove the empty one.'
      : null) ??
    (party.endWithTrack && party.music.tracks.length === 0
      ? 'Raid party: “Until the song ends” needs a song. Add one, or set the seconds.'
      : null)
  );
}

/**
 * The first problem with an alert's look, for its test button: tests send the
 * unsaved design, so an emptied number box gets a plain sentence here instead
 * of the server's schema text.
 */
export function alertDesignProblem(alert: Pick<StreamAlert, 'name' | 'design'>): string | null {
  const name = alert.name.trim();
  return designProblem(alert.design, name ? `“${name}”` : 'This alert');
}

/** The first problem with the Raid Party as edited, for its test button (null when fine). */
export function raidPartyProblem(party: RaidPartyConfig): string | null {
  return partyProblem(party);
}

/** The first problem with one alert (its name, trigger and design), or null. */
export function alertProblem(alert: StreamAlert): string | null {
  const name = alert.name.trim();
  if (!name) return 'Give every alert a name.';
  if (Array.from(name).length > STREAM_ALERT_NAME_MAX) {
    return `“${name}”: keep the name to ${STREAM_ALERT_NAME_MAX} characters.`;
  }
  const who = `“${name}”`;
  const trigger = alert.trigger;
  if (trigger.type === 'goal') {
    if (!Number.isFinite(trigger.target)) return `${who} needs a target.`;
    const target = numberProblem([[`${who}: target`, trigger.target, 1, STREAM_ALERT_TARGET_MAX]]);
    if (target) return target;
    if (trigger.metric === 'bits' && trigger.scope === 'total') {
      return `${who}: Twitch has no all-time bits total. Use This stream or Since.`;
    }
    if (trigger.scope === 'since' && !trigger.since) {
      return `${who} needs a start. Click “Start counting now”.`;
    }
  } else if (trigger.type === 'twitch-goal') {
    if (trigger.goalTypes.length === 0) return `${who}: pick at least one kind of Twitch goal.`;
  } else {
    const min = numberProblem([
      [`${who}: smallest amount`, trigger.min, 0, STREAM_ALERT_TARGET_MAX],
    ]);
    if (min) return min;
  }
  return designProblem(alert.design, who);
}

/**
 * A readable problem before the schema's own checks (empty number boxes, a
 * goal without a target or date), or null. Run on the prepared section.
 */
export function streamAlertsProblem(section: StreamAlerts): string | null {
  if (section.alerts.length > STREAM_ALERTS_MAX) return `Up to ${STREAM_ALERTS_MAX} alerts.`;
  const general = numberProblem([
    ['Master volume', section.general.masterVolume, 0, 100],
    ['Pause between alerts', section.general.gapMs, 0, 3000],
  ]);
  if (general) return general;
  const ids = new Set<string>();
  for (const alert of section.alerts) {
    const problem = alertProblem(alert);
    if (problem) return problem;
    if (ids.has(alert.id)) return `“${alert.name.trim()}” is listed twice. Remove one copy.`;
    ids.add(alert.id);
  }
  return partyProblem(section.raidParty);
}

// ── Manual party ────────────────────────────────────────────────────────────

/** What "Start raid party now" sends, checked: a Twitch name (or blank for none) and a viewer count. */
export function manualPartyInput(
  raider: string,
  viewers: number,
): { ok: true; raider: string; viewers: number } | { ok: false; error: string } {
  const name = raider.trim().replace(/^@+/, '');
  if (name && !/^[A-Za-z0-9_]{1,25}$/.test(name)) {
    return { ok: false, error: 'Use a Twitch name: letters, numbers and _ only, up to 25.' };
  }
  if (!Number.isInteger(viewers) || viewers < 0 || viewers > 10_000_000) {
    return { ok: false, error: 'Viewers: use a whole number of 0 or more.' };
  }
  return { ok: true, raider: name, viewers };
}

// ── Live status (heartbeat, party, goal progress) ───────────────────────────

export interface StreamAlertsStatusView {
  /** The overlay checked in within the last 30 seconds. */
  overlayOpen: boolean;
  /** A raid party is playing now. */
  partyRunning: boolean;
  /** Each dashboard goal's count in its current window, by alert id. */
  counts: Record<string, number>;
}

export const EMPTY_STATUS: StreamAlertsStatusView = {
  overlayOpen: false,
  partyRunning: false,
  counts: {},
};

const flag = (value: unknown) => value === true || value === 1 || value === '1';

/**
 * The status action's answer read defensively, so a failed or older answer
 * shows "Not open" rather than breaking the page.
 */
export function readStreamAlertsStatus(raw: unknown): StreamAlertsStatusView {
  if (!raw || typeof raw !== 'object') return EMPTY_STATUS;
  const value = raw as Record<string, unknown>;
  const source =
    value.status && typeof value.status === 'object'
      ? (value.status as Record<string, unknown>)
      : value;
  const counts: Record<string, number> = {};
  const goals = source.goals ?? source.progress ?? source.counts;
  if (Array.isArray(goals)) {
    for (const goal of goals) {
      if (!goal || typeof goal !== 'object') continue;
      const entry = goal as Record<string, unknown>;
      const id = entry.alertId ?? entry.id;
      const count = entry.count ?? entry.current;
      if (typeof id === 'string' && typeof count === 'number' && Number.isFinite(count)) {
        counts[id] = count;
      }
    }
  } else if (goals && typeof goals === 'object') {
    for (const [id, entry] of Object.entries(goals as Record<string, unknown>)) {
      const count =
        typeof entry === 'number'
          ? entry
          : entry && typeof entry === 'object'
            ? (entry as Record<string, unknown>).count
            : null;
      if (typeof count === 'number' && Number.isFinite(count)) counts[id] = count;
    }
  }
  return {
    overlayOpen: flag(source.overlayOpen ?? source.overlay ?? source.heartbeat ?? source.open),
    partyRunning: flag(source.partyRunning ?? source.partyOn ?? source.party ?? source.running),
    counts,
  };
}

/** A label for every Twitch goal type, without the follower repeat. */
export const TWITCH_GOAL_CHOICES: readonly { types: TwitchGoalType[]; label: string }[] = [
  { types: ['follow', 'follower'], label: TWITCH_GOAL_TYPE_LABELS.follower },
  { types: ['subscription_count'], label: TWITCH_GOAL_TYPE_LABELS.subscription_count },
  { types: ['subscription'], label: TWITCH_GOAL_TYPE_LABELS.subscription },
  { types: ['new_subscription_count'], label: TWITCH_GOAL_TYPE_LABELS.new_subscription_count },
  { types: ['new_subscription'], label: TWITCH_GOAL_TYPE_LABELS.new_subscription },
  { types: ['new_bit'], label: TWITCH_GOAL_TYPE_LABELS.new_bit },
  { types: ['new_cheerer'], label: TWITCH_GOAL_TYPE_LABELS.new_cheerer },
];

/** Tick or untick one Twitch goal choice (both follower spellings go together). */
export function toggleGoalTypes(
  current: readonly TwitchGoalType[],
  types: readonly TwitchGoalType[],
): TwitchGoalType[] {
  const on = types.every((type) => current.includes(type));
  const next = on
    ? current.filter((type) => !types.includes(type))
    : [...current, ...types.filter((type) => !current.includes(type))];
  return TWITCH_GOAL_TYPES.filter((type) => next.includes(type));
}
