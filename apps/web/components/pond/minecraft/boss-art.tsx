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
  bramblehorn: { file: 'bramblehorn', width: 760, height: 592 },
  croakthulhu: { file: 'croakthulhu', width: 760, height: 560 },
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
