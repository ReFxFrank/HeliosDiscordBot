'use server';

import { headers } from 'next/headers';
import { DECK_OBS_RESULTS_MAX, DECK_PRESS_ID } from '@refx/shared';
import { deckLive, type DeckLive, type DeckPressReason, type DeckPressResult } from './frog-deck';
import { prismaDeckDeps, runDeckPress } from './frog-deck-press';
import { clientIp } from './public-rate-limit';
import { isTtsQueueStaff } from './tts-queue';
import {
  viewerActionAllowed,
  viewerDeckModAllowed,
  viewerDeckStatusAllowed,
} from './viewer-rate-limit';
import { readViewer } from './viewer-session';
import { loadViewerSite } from './viewer-site';
import { loadTtsQueueAccess } from './viewer-tts-queue';

/**
 * The mods' Frog Deck on the viewer site (/c/<channel>/deck, the homepage
 * channel's /deck): press a button, and the overlay's live state for the
 * buttons. Server actions (a POST with Next's Origin check; the session
 * cookie is sameSite lax).
 *
 * Who may press is decided exactly like the mods' TTS queue: the channel's
 * broadcaster or a current Twitch mod, signed in with the viewer site's
 * Twitch sign-in, asked of Twitch again (fresh) on every press, so someone
 * unmodded a moment ago can't press. A press names only a button: the
 * server reads that button from the saved deck, checks it's marked for mods
 * and builds the event itself, so a mod can never send anything the
 * streamer didn't put on the deck. Every press is logged with the mod's
 * login (Logs → Frog Deck).
 *
 * In order: the arguments, a per-IP limit on every call (before anything is
 * read), the page's gate (the deck's mod switch, the viewer site, only the
 * server the channel belongs to), the viewer's session, a per-mod limit,
 * the fresh mod check, the button, then the shared press (stream confirm,
 * the channel's press limit).
 */

const GUILD_ID = /^\d{17,20}$/;
const BUTTON_ID = /^[a-z0-9-]{1,40}$/;

const MESSAGES: Record<Exclude<DeckPressReason, 'confirm'>, string> = {
  rate_limited: 'That’s a lot of presses. Wait a few seconds.',
  unavailable: 'The Frog Deck isn’t open for mods right now.',
  signin: 'Sign in with Twitch again first.',
  forbidden: 'Only the channel’s mods can use the deck.',
  unchecked: 'Twitch didn’t answer whether you’re a mod. Try again in a moment.',
  gone: 'That button isn’t on the deck any more. The page will refresh.',
  invalid: 'That button can’t be pressed.',
  error: 'Something went wrong. Try again in a moment.',
};

const refused = (
  reason: Exclude<DeckPressReason, 'confirm'>,
  message = MESSAGES[reason],
): DeckPressResult => ({
  ok: false,
  reason,
  message,
});

export async function modDeckPress(
  guildId: unknown,
  buttonId: unknown,
  confirm: unknown,
): Promise<DeckPressResult> {
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId)) return refused('unavailable');
  if (typeof buttonId !== 'string' || !BUTTON_ID.test(buttonId)) return refused('gone');

  const ip = clientIp(await headers());
  if (!(await viewerActionAllowed(ip))) return refused('rate_limited');

  const site = await loadViewerSite(guildId, 'deck');
  if (!site) return refused('unavailable');
  const viewer = await readViewer(guildId);
  if (!viewer) return refused('signin');
  if (!(await viewerDeckModAllowed(guildId, viewer.sub))) return refused('rate_limited');

  const access = await loadTtsQueueAccess(guildId, site.channel, viewer, { fresh: true });
  if (!isTtsQueueStaff(access)) {
    return refused(
      access.kind === 'signin' ? 'signin' : access.kind === 'unchecked' ? 'unchecked' : 'forbidden',
    );
  }

  // The saved button, never anything from the page.
  const button = site.config.deck.buttons.find((entry) => entry.id === buttonId);
  if (!button) return refused('gone');
  if (!button.mods) return refused('forbidden', 'Only the streamer can press that one.');

  try {
    return await runDeckPress(
      {
        guildId,
        action: button.action,
        label: button.label,
        buttonId: button.id,
        confirm: confirm === true,
        config: site.config,
        who: { kind: 'mod', twitchUserId: viewer.sub, login: viewer.login, name: viewer.name },
      },
      prismaDeckDeps,
    );
  } catch (err) {
    console.error('Frog Deck mod press failed', { guildId, err });
    return refused('error');
  }
}

/** The press ids a mods' deck is waiting on (each one checked; at most DECK_OBS_RESULTS_MAX). */
function readPressIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, DECK_OBS_RESULTS_MAX)
    .filter((id): id is string => typeof id === 'string' && DECK_PRESS_ID.test(id));
}

/**
 * The live state for the mods' buttons (active scene, mutes, live, the
 * overlay's answers to presses), polled every two seconds while the deck is
 * open. A kept mod answer is fine for looking; only names the mods' buttons
 * use are sent. Of the overlay's answers, only those to `pressIds` come
 * back: the presses this deck made itself (modDeckPress hands each presser
 * its own random id), since an answer names the scene, source or input the
 * press used and the streamer's own presses aren't the mods' business.
 *
 * `live: null` when the visitor isn't (or is no longer) let in, so the page
 * renders again and says why; `busy` when only the status limit was hit, so
 * the deck keeps what it shows and asks again later instead.
 */
export async function modDeckStatus(
  guildId: unknown,
  pressIds: unknown = [],
): Promise<{ live: DeckLive | null; busy?: true }> {
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId)) return { live: null };
  if (!(await viewerDeckStatusAllowed(clientIp(await headers()))))
    return { live: null, busy: true };
  const site = await loadViewerSite(guildId, 'deck');
  if (!site) return { live: null };
  const viewer = await readViewer(guildId);
  if (!viewer) return { live: null };
  const access = await loadTtsQueueAccess(guildId, site.channel, viewer);
  if (!isTtsQueueStaff(access)) return { live: null };
  const buttons = site.config.deck.buttons.filter((button) => button.mods);
  return {
    live: deckLive(await prismaDeckDeps.readStatus(guildId), buttons, readPressIds(pressIds)),
  };
}
