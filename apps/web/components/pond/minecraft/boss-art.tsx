/**
 * The bosses, drawn outside the game with the game's own models and textures
 * (so they are no screenshots). The files are in public/minecraft/bosses.
 */
export const BOSS_PICTURES: Record<string, { file: string; width: number; height: number }> = {
  frogzilla: { file: 'frogzilla', width: 520, height: 332 },
  boss: { file: 'swamp-king', width: 304, height: 520 },
  slimeking: { file: 'king-slime', width: 520, height: 481 },
  frost: { file: 'frost-giant', width: 481, height: 520 },
  waves: { file: 'minotaur', width: 423, height: 520 },
  queenbee: { file: 'queen-bee', width: 520, height: 431 },
  spiderqueen: { file: 'spider-queen', width: 520, height: 252 },
  mimic: { file: 'mimic', width: 342, height: 520 },
  twins: { file: 'twin-knights', width: 477, height: 520 },
  bramblehorn: { file: 'bramblehorn', width: 760, height: 592 },
  sandworm: { file: 'sand-worm', width: 760, height: 652 },
  clockwork: { file: 'clockwork-giant', width: 449, height: 760 },
  croakthulhu: { file: 'croakthulhu', width: 760, height: 560 },
  stormdragon: { file: 'storm-dragon', width: 760, height: 572 },
  shadowking: { file: 'shadow-frog-king', width: 760, height: 674 },
};

/** All decoration: the words under it say who it is. */
export function BossArt({ id }: { id: string }) {
  const picture = BOSS_PICTURES[id];
  if (!picture) return null;
  return (
    <img
      src={`/minecraft/bosses/${picture.file}.webp`}
      alt=""
      width={picture.width}
      height={picture.height}
      loading="lazy"
      decoding="async"
    />
  );
}
