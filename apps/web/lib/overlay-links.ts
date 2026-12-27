/**
 * Overlay link helpers that client components can use too (no database or
 * Node imports). The links themselves are made in @refx/database.
 */

export type ResettableOverlay =
  'player' | 'counters' | 'points' | 'tts' | 'bonk' | 'rewards' | 'alerts' | 'frogs';

/** The dashboard page (under /servers/<id>/twitch/) that shows each overlay's link. */
export const OVERLAY_LINK_PAGES: Record<ResettableOverlay, string> = {
  player: 'songs',
  counters: 'counters',
  points: 'points',
  tts: 'tts',
  bonk: 'bonk',
  rewards: 'rewards',
  alerts: 'stream-alerts',
  frogs: 'frogs',
};

/** What the overlay is called in the reset confirmation. */
const OVERLAY_NAMES: Record<ResettableOverlay, string> = {
  player: 'song player',
  counters: 'counter overlay',
  points: 'points overlay',
  tts: 'text to speech overlay',
  bonk: 'Bonk overlay',
  rewards: 'reward alerts overlay',
  alerts: 'Stream Alerts overlay',
  frogs: 'frog box overlay',
};

/** The question asked before a link is reset; it has to say the old link stops working. */
export function overlayResetConfirmText(purpose: ResettableOverlay): string {
  const name = OVERLAY_NAMES[purpose];
  const which =
    purpose === 'counters' ? 'Every counter’s OBS link stops' : `The old ${name} link stops`;
  return `Reset the ${name} link? ${which} working straight away, so you’ll need to paste the new one into OBS. Do this if the link leaked.`;
}
