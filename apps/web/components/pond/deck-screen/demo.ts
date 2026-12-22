import type { TwitchDeckButton } from '@refx/shared';
import type { DeckLive, DeckPressResult } from '../../../lib/frog-deck';

/** Dev previews only: presses answer here instead of on the server, and how. */
export type DeckDemo = boolean | 'warn' | 'fail';

/** What a press would change in OBS: the scene on air. */
export function demoLive(live: DeckLive, { action }: TwitchDeckButton): DeckLive {
  return action.type === 'scene' ? { ...live, scene: action.scene } : live;
}

export async function demoAnswer(demo: DeckDemo): Promise<DeckPressResult> {
  await new Promise((resolve) => setTimeout(resolve, 500));
  if (demo === 'warn') {
    return {
      ok: true,
      warn: true,
      message:
        'Sent, but the Bonk overlay isn’t open in OBS or Streamlabs, so nothing will happen.',
    };
  }
  if (demo === 'fail') {
    return { ok: false, message: 'Something went wrong. Try again in a moment.' };
  }
  return { ok: true, message: 'Sent. (preview)' };
}
