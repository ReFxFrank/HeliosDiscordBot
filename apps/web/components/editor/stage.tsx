import { Art } from '../pond/art';

/** The preview: the whole picture at its own shape, as big as fits, never stretched or cut. */
export function Stage({ wide }: { wide: boolean }) {
  return (
    <div className="ed-stage">
      <div
        className="ed-frame"
        data-wide={wide ? '' : undefined}
        role="img"
        aria-label={wide ? 'Preview: an example 16:9 video' : 'Preview: an example 9:16 video'}
      >
        <div className="ed-pic ed-pic-game">
          <span className="ed-moon" />
          <Art n="reeds" className="ed-reeds" />
          <Art n="pad" tone="dark" className="ed-pad" />
          <Art n="mushroom" className="ed-mush" />
        </div>
        <div className="ed-pic ed-pic-cam">
          <Art n="frog" wear="headphones" mood="wow" still />
        </div>
        <span className="ed-tag">thesleepyfroggo</span>
        <span className="ed-words">did you hear it too?</span>
      </div>
    </div>
  );
}
