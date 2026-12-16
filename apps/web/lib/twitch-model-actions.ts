'use server';

import {
  bonkHotkeyEvent,
  bonkHotkeyMissing,
  bonkOverlayKey,
  modelActionDefaultsForHotkey,
  parseBonkOverlayStatus,
  pushBonkEvent,
  twitchModelActionSchema,
  type TwitchBonkOverlayStatus,
  type TwitchModelActionInput,
} from '@refx/shared';
import { assertCanManage, getManageableGuilds, requireSession } from './auth-guards';
import type { ActionResult } from './config-core';
import { getRedis } from './redis';
import { freshBonkOverlayStatus } from './twitch-bonk';

/**
 * The Model page's controls: play a model action (or any hotkey of the loaded
 * model) on stream now, and the Bonk overlay's live status, which carries the
 * loaded model's hotkey list. Model actions press VTube Studio hotkeys through
 * the Bonk overlay in OBS, so it has to be open and allowed in VTube Studio.
 */

export interface ModelActionResult extends ActionResult {
  /** Sent, but something the streamer should know (e.g. the overlay isn't open). */
  note?: string;
}

/** What "Play" presses: the hotkey and, for an expression, how it switches. */
export type ModelActionPlayInput = Pick<TwitchModelActionInput, 'hotkey' | 'kind' | 'expression'> & {
  /** How long an animation or other hotkey runs (seconds); a known one is looked up when left out. */
  length?: number;
};

async function readOverlayStatus(guildId: string): Promise<TwitchBonkOverlayStatus | null> {
  const raw = await getRedis()
    .get(bonkOverlayKey(guildId))
    .catch(() => null);
  return freshBonkOverlayStatus(parseBonkOverlayStatus(raw));
}

/**
 * Play an action on stream from the dashboard, with the choices on screen
 * (saved or not). Works while offline and while model actions are switched
 * off, like Bonk's test throws; the overlay has to be open in OBS.
 */
export async function modelActionPlay(
  guildId: string,
  input: ModelActionPlayInput,
): Promise<ModelActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  // Raw hotkeys never play as a plain toggle (it would stay on): expressions
  // switch back off after their seconds, INTERACT ones after 3.
  const type =
    input?.kind === 'animation'
      ? 'TriggerAnimation'
      : input?.kind === 'expression'
        ? 'ToggleExpression'
        : '';
  const defaults = modelActionDefaultsForHotkey({ name: String(input?.hotkey?.name ?? ''), type });
  const requested = input?.expression;
  const expression =
    !requested || requested.mode === 'toggle'
      ? defaults.expression
      : requested;
  // Checked with the same rules as a saved action (a placeholder id and label).
  const parsed = twitchModelActionSchema.safeParse({
    id: 'act-play',
    label: 'Play',
    hotkey: input?.hotkey,
    kind: input?.kind,
    expression,
    length: input?.length ?? defaults.length,
  });
  if (!parsed.success) {
    return { ok: false, error: 'Pick a hotkey from the model, or type its name.' };
  }
  const action = parsed.data;
  try {
    await pushBonkEvent(getRedis(), guildId, bonkHotkeyEvent(action, 'dashboard', 'Dashboard'));
  } catch {
    return { ok: false, error: 'Couldn’t send it. Try again in a moment.' };
  }
  const status = await readOverlayStatus(guildId);
  if (!status) {
    return {
      ok: true,
      note: 'Sent, but the Bonk overlay isn’t open in OBS, so nothing will happen.',
    };
  }
  if (status.vts !== 'connected') {
    return {
      ok: true,
      note: 'Sent, but the overlay isn’t connected to VTube Studio, so nothing will happen.',
    };
  }
  if (!status.model) {
    return { ok: true, note: 'Sent, but no model is loaded in VTube Studio.' };
  }
  if (bonkHotkeyMissing(status, action.hotkey)) {
    // Sent anyway: the overlay reads the hotkey list again when it can't find one.
    return {
      ok: true,
      note: `Sent, but ‘${status.model.name}’ doesn’t list a hotkey called “${action.hotkey.name}”, so it may not play.`,
    };
  }
  return { ok: true };
}

/**
 * Switch every expression off on the loaded model and clear anything waiting
 * in the overlay's queue. For when something's stuck.
 */
export async function modelReset(guildId: string): Promise<ModelActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  try {
    await pushBonkEvent(getRedis(), guildId, { type: 'model-reset', by: 'Dashboard' });
  } catch {
    return { ok: false, error: 'Couldn’t send it. Try again in a moment.' };
  }
  const status = await readOverlayStatus(guildId);
  if (!status) {
    return {
      ok: true,
      note: 'Sent, but the Bonk overlay isn’t open in OBS, so nothing will happen.',
    };
  }
  if (status.vts !== 'connected') {
    return {
      ok: true,
      note: 'Sent, but the overlay isn’t connected to VTube Studio, so nothing will happen.',
    };
  }
  return { ok: true };
}

/**
 * The overlay's live status (with the loaded model's hotkeys). Polled every
 * few seconds by the Model page, so it checks access without spending the
 * mutation rate limit that assertCanManage enforces.
 */
export async function modelActionsStatus(
  guildId: string,
): Promise<{ status: TwitchBonkOverlayStatus | null }> {
  const session = await requireSession();
  if (!getManageableGuilds(session).some((guild) => guild.id === guildId)) {
    return { status: null };
  }
  return { status: await readOverlayStatus(guildId) };
}
