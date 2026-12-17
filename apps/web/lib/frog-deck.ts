import {
  bonkHotkeyEvent,
  bonkHotkeyMissing,
  deckAppName,
  type DeckApp,
  type DeckMediaState,
  type DeckObsCommand,
  type DeckObsResult,
  type DeckObsState,
  type TwitchBonkDeckEvent,
  type TwitchBonkHotkeyEvent,
  type TwitchBonkModelResetEvent,
  type TwitchBonkOverlayStatus,
  type TwitchBonkVtsState,
  type TwitchDeckAction,
  type TwitchDeckButton,
  type TwitchModelActionsConfig,
} from '@refx/shared';

/**
 * The Frog Deck's rules, shared by the dashboard, the mods' deck and their
 * server actions: what a press sends, what its toast says, and what each
 * button shows from the Bonk overlay's live status. Pure and client safe.
 */

/** How often an open, visible deck asks for the overlay's status. */
export const DECK_STATUS_POLL_MS = 2_000;
/**
 * How long a Go Live / End Stream button stays armed after the first tap.
 * The second tap is a guard in the deck against slips, not a server check:
 * whoever presses is already allowed to press that button.
 */
export const DECK_ARM_MS = 3_000;
/** How long a deck waits for the overlay's answer to an OBS press. */
export const DECK_RESULT_WAIT_MS = 8_000;
/**
 * Presses per channel and kind of presser (the dashboard has its own bucket,
 * the mods share one), so mods pressing a lot can never lock the streamer out
 * of her own deck. Plenty for flicking through scenes.
 */
export const DECK_PRESS_LIMIT = { limit: 10, seconds: 5 } as const;

/** Why a press didn't go out. 'confirm': tap again (stream start/stop). */
export type DeckPressReason =
  | 'confirm'
  | 'rate_limited'
  | 'unavailable'
  | 'signin'
  | 'forbidden'
  | 'unchecked'
  | 'gone'
  | 'invalid'
  | 'error';

export interface DeckPressResult {
  ok: boolean;
  /** The toast. */
  message: string;
  /** Sent, but something to know (the overlay isn't open…): shown as a note, not a success. */
  warn?: boolean;
  /** For OBS presses: the overlay's answer comes back in its status under this id. */
  pressId?: string;
  reason?: DeckPressReason;
}

// ── What a press sends ──────────────────────────────────────────────────────

/** The OBS command for an OBS button, or null for the other kinds. */
export function deckObsCommand(action: TwitchDeckAction): DeckObsCommand | null {
  switch (action.type) {
    case 'scene':
      return { type: 'scene', scene: action.scene };
    case 'mute':
      return { type: 'mute', input: action.input, mode: action.mode };
    case 'stream':
      return { type: 'stream', mode: action.mode };
    case 'source':
      return { type: 'source', scene: action.scene, source: action.source, mode: action.mode };
    case 'media':
      return { type: 'media', input: action.input, mode: action.mode };
    default:
      return null;
  }
}

export type DeckPlan =
  | { kind: 'obs'; event: TwitchBonkDeckEvent }
  | { kind: 'vts'; event: TwitchBonkHotkeyEvent | TwitchBonkModelResetEvent }
  | { kind: 'say'; message: string }
  | { kind: 'error'; message: string };

/**
 * What one press sends: an OBS command or a VTube Studio hotkey for the Bonk
 * overlay (the same hotkey event as a model action), or a chat message for
 * the bot. A saved model action is looked up now, so the button follows
 * edits on the Model page.
 */
export function planDeckPress(
  action: TwitchDeckAction,
  context: { modelActions: Pick<TwitchModelActionsConfig, 'actions'>; pressId: string; by: string },
): DeckPlan {
  const obs = deckObsCommand(action);
  if (obs)
    return { kind: 'obs', event: { type: 'deck', id: context.pressId, obs, by: context.by } };
  switch (action.type) {
    case 'hotkey':
      return { kind: 'vts', event: bonkHotkeyEvent(action, 'dashboard', context.by) };
    case 'model-action': {
      const saved = context.modelActions.actions.find((entry) => entry.id === action.actionId);
      if (!saved) {
        return {
          kind: 'error',
          message:
            'The model action this button plays was deleted. Edit the button on the dashboard.',
        };
      }
      return { kind: 'vts', event: bonkHotkeyEvent(saved, 'dashboard', context.by) };
    }
    case 'model-reset':
      return { kind: 'vts', event: { type: 'model-reset', by: context.by } };
    case 'say':
      return { kind: 'say', message: action.message };
    default:
      return { kind: 'error', message: 'This button can’t be pressed.' };
  }
}

/**
 * Sent, but it won't do anything yet, and why (the overlay is closed, OBS or
 * VTube Studio isn't connected…), or null when all looks well. The press is
 * sent either way: the overlay may just be reconnecting. `audience`: mods
 * have no Frog Deck page to set anything up on, so they're told who can.
 */
export function deckPressNote(
  plan: DeckPlan,
  status: TwitchBonkOverlayStatus | null,
  audience: 'dashboard' | 'mod' = 'dashboard',
): string | null {
  if (plan.kind === 'say' || plan.kind === 'error') return null;
  if (!status)
    return 'Sent, but the Bonk overlay isn’t open in OBS or Streamlabs, so nothing will happen.';
  if (plan.kind === 'obs') {
    const obs = status.obs?.state;
    if (!obs || obs === 'off') {
      return audience === 'mod'
        ? 'Sent, but the streamer hasn’t connected OBS or Streamlabs to the deck yet.'
        : 'Sent, but OBS or Streamlabs control isn’t set up on the Bonk overlay yet (see Connect your streaming app on the Frog Deck page).';
    }
    const app = deckStatusApp(status);
    const name = deckAppName(app ?? 'obs');
    if (obs === 'auth-failed')
      return app === 'streamlabs'
        ? 'Sent, but Streamlabs turned the overlay’s API token down.'
        : 'Sent, but OBS turned the overlay’s password down.';
    if (obs !== 'connected') return `Sent, but the overlay can’t reach ${name} right now.`;
    return null;
  }
  if (status.vts !== 'connected') {
    return 'Sent, but the overlay isn’t connected to VTube Studio, so nothing will happen.';
  }
  if (!status.model) return 'Sent, but no model is loaded in VTube Studio.';
  if (plan.event.type === 'hotkey' && bonkHotkeyMissing(status, plan.event.hotkey)) {
    return `Sent, but ‘${status.model.name}’ doesn’t list a hotkey called “${plan.event.hotkey.name}”.`;
  }
  return null;
}

/**
 * Which app the overlay's deck talks to, or null when neither is set up.
 * Overlays from before Streamlabs support only spoke to OBS.
 */
export function deckStatusApp(status: TwitchBonkOverlayStatus | null): DeckApp | null {
  const obs = status?.obs;
  if (!obs || obs.state === 'off') return null;
  return obs.app ?? 'obs';
}

/** The toast for a press that went out with nothing to warn about. */
export function deckSentMessage(plan: DeckPlan, app: DeckApp | null = null): string {
  if (plan.kind === 'obs') return `Sent to ${deckAppName(app ?? 'obs')}.`;
  if (plan.kind === 'vts') return 'Sent to VTube Studio.';
  if (plan.kind === 'say') return 'Sent to chat.';
  return plan.message;
}

/** "Scene: Live", "Mute: Mic/Aux"… for lists, logs and the editor. */
export function deckActionSummary(
  action: TwitchDeckAction,
  modelActions?: Pick<TwitchModelActionsConfig, 'actions'>,
): string {
  switch (action.type) {
    case 'scene':
      return `Switch to scene “${action.scene}”`;
    case 'mute':
      return `${action.mode === 'toggle' ? 'Mute / unmute' : action.mode === 'mute' ? 'Mute' : 'Unmute'} “${action.input}”`;
    case 'stream':
      return action.mode === 'start' ? 'Start the stream' : 'End the stream';
    case 'source':
      return `${action.mode === 'toggle' ? 'Show / hide' : action.mode === 'show' ? 'Show' : 'Hide'} “${action.source}” in “${action.scene}”`;
    case 'media': {
      const verb = {
        toggle: 'Play / pause',
        play: 'Play',
        pause: 'Pause',
        restart: 'Restart',
        stop: 'Stop',
      }[action.mode];
      return `${verb} “${action.input}”`;
    }
    case 'hotkey':
      return action.kind === 'expression'
        ? `Expression “${action.hotkey.name}”${action.expression.mode === 'timed' ? ` for ${action.expression.seconds}s` : ` (${action.expression.mode})`}`
        : `Hotkey “${action.hotkey.name}”`;
    case 'model-action': {
      const saved = modelActions?.actions.find((entry) => entry.id === action.actionId);
      return saved ? `Model action “${saved.label}”` : 'A model action that was deleted';
    }
    case 'model-reset':
      return 'Reset the model (expressions off)';
    case 'say':
      return `Say “${action.message.length > 60 ? `${action.message.slice(0, 59)}…` : action.message}”`;
  }
}

// ── Live state on the buttons ───────────────────────────────────────────────

/** What a deck shows of the overlay's status (only what its buttons need). */
export interface DeckLive {
  /** The Bonk overlay is open (its heartbeat is fresh). */
  overlay: boolean;
  /** 'unknown': the overlay is from before the deck (refresh it in OBS). */
  obs: DeckObsState | 'unknown';
  /** OBS or Streamlabs (null until the overlay has one set up), for the pill's words. */
  app: DeckApp | null;
  vts: TwitchBonkVtsState | null;
  model: boolean;
  /** The program scene, when a button switches to it. */
  scene: string | null;
  streaming: boolean;
  muted: Record<string, boolean>;
  media: Record<string, DeckMediaState>;
  /** By deckItemKey(scene, source). */
  shown: Record<string, boolean>;
  results: DeckObsResult[];
}

export const deckItemKey = (scene: string, source: string) => `${scene}\u0000${source}`;

const has = (record: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(record, key);

export const DECK_LIVE_NONE: DeckLive = {
  overlay: false,
  obs: 'unknown',
  app: null,
  vts: null,
  model: false,
  scene: null,
  streaming: false,
  muted: {},
  media: {},
  shown: {},
  results: [],
};

/**
 * The live state for these buttons. Only names the buttons use are kept, so
 * the mods' deck never carries the rest of her OBS setup. `pressIds`: keep
 * only the overlay's answers to these presses (the mods' deck passes the
 * presses it made itself, since an answer names the scene or source the
 * press used); leave it out for every answer (the dashboard).
 */
export function deckLive(
  status: TwitchBonkOverlayStatus | null,
  buttons: readonly Pick<TwitchDeckButton, 'action'>[],
  pressIds?: readonly string[],
): DeckLive {
  if (!status) return DECK_LIVE_NONE;
  const obs = status.obs;
  const scenes = new Set<string>();
  const inputs = new Set<string>();
  const media = new Set<string>();
  const items = new Set<string>();
  for (const { action } of buttons) {
    if (action.type === 'scene') scenes.add(action.scene);
    if (action.type === 'mute') inputs.add(action.input);
    if (action.type === 'media') media.add(action.input);
    if (action.type === 'source') items.add(deckItemKey(action.scene, action.source));
  }
  const muted: Record<string, boolean> = {};
  const playing: Record<string, DeckMediaState> = {};
  const shown: Record<string, boolean> = {};
  for (const input of obs?.inputs ?? [])
    if (inputs.has(input.name)) muted[input.name] = input.muted;
  for (const entry of obs?.media ?? [])
    if (media.has(entry.name)) playing[entry.name] = entry.state;
  for (const item of obs?.items ?? []) {
    const key = deckItemKey(item.scene, item.source);
    if (items.has(key) && !has(shown, key)) shown[key] = item.enabled;
  }
  return {
    overlay: true,
    obs: obs?.state ?? 'unknown',
    app: deckStatusApp(status),
    vts: status.vts,
    model: Boolean(status.model),
    scene: obs?.scene && scenes.has(obs.scene) ? obs.scene : null,
    streaming: obs?.state === 'connected' && obs.streaming,
    muted,
    media: playing,
    shown,
    results: (obs?.results ?? []).filter((result) => !pressIds || pressIds.includes(result.id)),
  };
}

export interface DeckButtonState {
  /** Lit up: the scene on air, the mic muted, live, the source shown, the media playing. */
  on: boolean;
  /** A short word under the label ("Muted", "Live"…), or null. */
  badge: string | null;
}

export function deckButtonState(
  button: Pick<TwitchDeckButton, 'action'>,
  live: DeckLive,
): DeckButtonState {
  const connected = live.obs === 'connected';
  const { action } = button;
  switch (action.type) {
    case 'scene': {
      const on = connected && live.scene === action.scene;
      return { on, badge: on ? 'On air' : null };
    }
    case 'mute': {
      if (!connected || !has(live.muted, action.input)) return { on: false, badge: null };
      const muted = live.muted[action.input] === true;
      return { on: muted, badge: muted ? 'Muted' : 'On' };
    }
    case 'stream':
      if (!connected) return { on: false, badge: null };
      return { on: live.streaming, badge: live.streaming ? 'Live' : 'Offline' };
    case 'source': {
      const key = deckItemKey(action.scene, action.source);
      if (!connected || !has(live.shown, key)) return { on: false, badge: null };
      return { on: live.shown[key] === true, badge: live.shown[key] ? 'Shown' : 'Hidden' };
    }
    case 'media': {
      if (!connected || !has(live.media, action.input)) return { on: false, badge: null };
      const state = live.media[action.input];
      return {
        on: state === 'playing',
        badge: state === 'playing' ? 'Playing' : state === 'paused' ? 'Paused' : null,
      };
    }
    default:
      return { on: false, badge: null };
  }
}

/** The overlay's answer to a press, once it's in the status. */
export function deckResultFor(live: DeckLive, pressId: string): DeckObsResult | null {
  return live.results.find((result) => result.id === pressId) ?? null;
}

/** The connection pills' words. */
export function deckObsLabel(live: DeckLive): { tone: 'good' | 'warn' | 'bad'; text: string } {
  if (!live.overlay) return { tone: 'bad', text: 'Overlay closed' };
  const name = deckAppName(live.app ?? 'obs');
  switch (live.obs) {
    case 'connected':
      // Going live has its own red pill next to this one.
      return { tone: 'good', text: name };
    case 'connecting':
      return { tone: 'warn', text: `${name} connecting…` };
    case 'auth-failed':
      return {
        tone: 'bad',
        text: live.app === 'streamlabs' ? 'Streamlabs token wrong' : 'OBS password wrong',
      };
    case 'unreachable':
      return { tone: 'bad', text: `${name} not found` };
    case 'off':
      return { tone: 'warn', text: 'OBS or Streamlabs not set up' };
    default:
      return { tone: 'warn', text: 'Refresh the overlay' };
  }
}

export function deckVtsLabel(live: DeckLive): { tone: 'good' | 'warn' | 'bad'; text: string } {
  if (!live.overlay) return { tone: 'bad', text: 'VTube Studio' };
  if (live.vts === 'connected')
    return live.model ? { tone: 'good', text: 'VTube Studio' } : { tone: 'warn', text: 'No model' };
  if (live.vts === 'authorizing') return { tone: 'warn', text: 'Allow in VTube Studio' };
  if (live.vts === 'connecting') return { tone: 'warn', text: 'VTube Studio…' };
  return { tone: 'bad', text: 'VTube Studio off' };
}

/** Which part of the stream setup a button needs (for the pills and dimming). */
export function deckButtonTarget(action: TwitchDeckAction): 'obs' | 'vts' | 'chat' {
  if (deckObsCommand(action)) return 'obs';
  return action.type === 'say' ? 'chat' : 'vts';
}
