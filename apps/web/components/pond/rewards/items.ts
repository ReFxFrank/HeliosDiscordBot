import { rewardIconPath, type TwitchReward } from '@refx/shared';
import type { RewardCard, RewardUsageView } from '../../../lib/viewer-rewards';

/** What stands on the shelf for a reward (things.tsx draws it). */
export type Thing =
  | { kind: 'hydrate' | 'survivor' | 'hug' | 'song' }
  /** The reward's own uploaded alert icon. */
  | { kind: 'icon'; src: string }
  | { kind: 'parcel'; emoji: string | null };

/** A reward as the shop shows it: the catalogue card, plus what the drawing needs. */
export interface ShopItem extends RewardCard {
  thing: Thing;
  /** How long its cooldowns last, in seconds, so the ring knows what full is. */
  waits: { all: number; mine: number };
  /** With a limit per stream: how many are left of how many. */
  stock: { left: number; of: number } | null;
  skipsQueue: boolean;
}

const DRAWN = [
  ['hydrate', /hydrat|\bwater\b|\bsip\b|\bdrink\b/i],
  ['survivor', /survivor|\bkiller\b/i],
  ['hug', /\bhugs?\b|\bcuddles?\b/i],
  ['song', /\bsongs?\b|\bmusic\b/i],
] as const;
const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/u;

function thingFor(reward: TwitchReward): Thing {
  const known = DRAWN.find(([, words]) => words.test(reward.title));
  if (known) return { kind: known[0] };
  const src = rewardIconPath(reward.icon);
  if (src) return { kind: 'icon', src };
  return { kind: 'parcel', emoji: EMOJI.exec(reward.title)?.[0] ?? null };
}

/** The shelf, in the catalogue's order. `cards` is rewardCards() of the same rewards. */
export function shopItems(
  cards: readonly RewardCard[],
  rewards: readonly TwitchReward[],
  usage: Map<string, RewardUsageView>,
): ShopItem[] {
  const byId = new Map(rewards.map((reward) => [reward.id, reward]));
  return cards.flatMap((card) => {
    const reward = byId.get(card.id);
    if (!reward) return [];
    const gone = usage.get(card.id)?.streamCount ?? 0;
    return {
      ...card,
      thing: thingFor(reward),
      waits: { all: reward.cooldown, mine: reward.userCooldown },
      stock:
        reward.perStream > 0
          ? { left: Math.max(0, reward.perStream - gone), of: reward.perStream }
          : null,
      skipsQueue: reward.skipQueue,
    };
  });
}

/** Points with their thousands marked, the same on the server and in the browser. */
export const count = (n: number): string => n.toLocaleString('en-US');
