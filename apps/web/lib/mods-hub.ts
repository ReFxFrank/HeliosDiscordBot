import { deckModsOpen } from '@refx/shared';
import { ttsAccessCheckNote, ttsQueueOpen, ttsQueueRecheckMs, type TtsQueueAccess } from './tts-queue';

/**
 * The mods' hub (/c/<channel>/mods, the homepage channel's /mods): where the
 * top bar's Mods button leads, so the streamer and her mods can start from
 * the homepage instead of keeping each tool's address. Mods sign in with
 * Twitch there and get a card for each tool the streamer switched on (the
 * Frog Deck, the TTS approval page); the streamer also gets the dashboard,
 * which has its own Discord sign-in. Who counts as a mod is the TTS queue's
 * rule (ttsQueueAccess), so the hub never offers a tool that would then turn
 * the same person away. Pure and client safe; the page is app/c/[channel]/mods.
 */

/**
 * The hub opens whenever a channel is set and the viewer site is switched on
 * (its Twitch sign-in is the site's), even with no mod tool on (it says so),
 * so the Mods button never leads to a 404 while it shows.
 */
export function modsHubOpen(config: { channel: string | null; rewards: { viewerSite: boolean } }): boolean {
  return Boolean(config.channel) && config.rewards.viewerSite;
}

/** The hub's error view words (its error.tsx): nothing on the hub is about rewards or charges. */
export const MODS_HUB_ERROR_MESSAGE = 'This page couldn’t be loaded just now. Try again in a moment.';

/** The mods' tools the hub can link to. */
export type ModTool = 'deck' | 'ttsqueue';

/** The tools switched on for mods, in the hub's order (the deck first: it's the one used live). */
export function modsHubTools(config: {
  channel: string | null;
  rewards: { viewerSite: boolean };
  tts: { enabled: boolean };
  deck: { modsEnabled: boolean };
}): ModTool[] {
  const tools: ModTool[] = [];
  if (deckModsOpen(config)) tools.push('deck');
  if (ttsQueueOpen(config)) tools.push('ttsqueue');
  return tools;
}

/** A tool card's words. */
export const MOD_TOOL_TEXT: Readonly<Record<ModTool, { title: string; description: string }>> = {
  deck: {
    title: 'Frog Deck',
    description: 'Press the streamer’s buttons: scenes, expressions and more.',
  },
  ttsqueue: {
    title: 'TTS approval',
    description: 'Listen to TTS messages and approve or reject them before they play.',
  },
};

/** The TTS card's count: "3 waiting", or "Nothing waiting". */
export function ttsWaitingLabel(count: number): string {
  return count > 0 ? `${count} waiting` : 'Nothing waiting';
}

/**
 * The TTS card's waiting count, asked for only when the hub shows that card
 * (the broadcaster or a mod, TTS approval on), so nobody else learns anything
 * about the queue, not even that it's empty: null (and `count` never called)
 * for everyone else. `count` may answer null itself (the database didn't).
 */
export async function modsHubWaitingCount(
  view: ModsHubView,
  count: () => Promise<number | null>,
): Promise<number | null> {
  return view.kind === 'tools' && view.tools.includes('ttsqueue') ? count() : null;
}

/**
 * Where the streamer's card goes: the dashboard's Twitch overview for this
 * server. Signed out, the dashboard sends her to /servers to sign in with
 * Discord, which then opens this server's dashboard (its overview, not this
 * Twitch page).
 */
export function modsHubDashboardHref(guildId: string): string {
  return `/servers/${encodeURIComponent(guildId)}/twitch`;
}

/**
 * What the hub shows under the hero (see ttsQueueAccess for the access kinds):
 * - signin: nobody signed in (the Twitch button);
 * - tools: the broadcaster or a current mod, with the tools that are on;
 * - no-tools: the same, but the streamer hasn't switched any tool on yet;
 * - not-in: signed in but not let in, with why and, for everyone the TTS
 *   queue keeps checking, how often the page asks again by itself.
 */
export type ModsHubView =
  | { kind: 'signin' }
  | { kind: 'tools'; role: 'broadcaster' | 'moderator'; tools: readonly ModTool[] }
  | { kind: 'no-tools'; role: 'broadcaster' | 'moderator' }
  | { kind: 'not-in'; title: string; body: string; recheckMs: number | null };

export function modsHubView(access: TtsQueueAccess, tools: readonly ModTool[], channel: string): ModsHubView {
  if (access.kind === 'signin') return { kind: 'signin' };
  if (access.kind === 'staff') {
    return tools.length > 0
      ? { kind: 'tools', role: access.role, tools }
      : { kind: 'no-tools', role: access.role };
  }
  // The same words (but for not-a-mod) and pace as the TTS queue page.
  const note =
    access.kind === 'denied'
      ? {
          title: 'This area is for the channel’s mods',
          body: `You’re signed in, but not as one of ${channel}’s mods. If you were just made a mod, give it a few minutes: this page checks again by itself.`,
        }
      : ttsAccessCheckNote(access, 'the mod tools');
  return { kind: 'not-in', ...note, recheckMs: ttsQueueRecheckMs(access) };
}
