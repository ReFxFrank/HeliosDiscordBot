import { describe, expect, it } from 'vitest';
import {
  aimTarget,
  bodyGone,
  bonkInstanceId,
  bounceOff,
  bounceOpacity,
  downwardness,
  fallbackAim,
  flinchValues,
  flinchWeight,
  headPosition,
  itemScaleForSize,
  parseKeptCalibrationPose,
  pathDirection,
  pathPoint,
  pickFromLeft,
  pixelToVts,
  planThrow,
  poseLooksCalibrating,
  rotateAround,
  sizeFraction,
  stepBody,
  vtsToPixel,
  type ModelPose,
} from './bonk-aim';

const SCREEN = { width: 1920, height: 1080 };

/** A repeatable stand-in for Math.random. */
function sequence(...values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length] ?? 0.5;
}

const pose = (over: Partial<ModelPose> = {}): ModelPose => ({
  positionX: 0,
  positionY: 0,
  rotation: 0,
  size: 0,
  ...over,
});

const close = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
};

describe('vtsToPixel / pixelToVts', () => {
  it('maps the corners and the middle, with +Y up', () => {
    close(vtsToPixel({ x: 0, y: 0 }, SCREEN), { x: 960, y: 540 });
    close(vtsToPixel({ x: -1, y: 1 }, SCREEN), { x: 0, y: 0 });
    close(vtsToPixel({ x: 1, y: -1 }, SCREEN), { x: 1920, y: 1080 });
  });

  it('round-trips', () => {
    const point = { x: 0.37, y: -0.62 };
    close(pixelToVts(vtsToPixel(point, SCREEN), SCREEN), point);
  });
});

describe('sizeFraction / itemScaleForSize', () => {
  it('runs 0..1 over the model sizes and clamps', () => {
    expect(sizeFraction(-100)).toBe(0);
    expect(sizeFraction(0)).toBe(0.5);
    expect(sizeFraction(100)).toBe(1);
    expect(sizeFraction(250)).toBe(1);
    expect(sizeFraction(Number.NaN)).toBe(0.5);
  });

  it('keeps items about normal size at size 0', () => {
    expect(itemScaleForSize(0)).toBeCloseTo(1, 6);
    expect(itemScaleForSize(-100)).toBeCloseTo(0.45, 6);
    expect(itemScaleForSize(100)).toBeCloseTo(1.55, 6);
  });
});

describe('rotateAround', () => {
  it('turns clockwise on screen', () => {
    // A point to the right of the origin ends up below it after 90°.
    close(rotateAround({ x: 10, y: 0 }, { x: 0, y: 0 }, 90), { x: 0, y: 10 });
    close(rotateAround({ x: 5, y: 5 }, { x: 5, y: 5 }, 123), { x: 5, y: 5 });
  });
});

describe('headPosition', () => {
  const calibration = { min: { x: 0, y: -0.2 }, max: { x: 0.1, y: -0.6 } };

  it('uses the smallest-size offset at size -100', () => {
    // Head = position − offset = (0, 0.2) → 20% above the middle.
    close(headPosition(pose({ size: -100 }), calibration, SCREEN), { x: 960, y: 432 });
  });

  it('blends the offsets by size', () => {
    // size 0 → offset (0.05, -0.4) → head (-0.05, 0.4).
    close(headPosition(pose({ size: 0 }), calibration, SCREEN), vtsToPixel({ x: -0.05, y: 0.4 }, SCREEN));
    close(headPosition(pose({ size: 100 }), calibration, SCREEN), vtsToPixel({ x: -0.1, y: 0.6 }, SCREEN));
  });

  it('follows the model position', () => {
    const moved = headPosition(pose({ positionX: 0.5, positionY: -0.3, size: -100 }), calibration, SCREEN);
    close(moved, vtsToPixel({ x: 0.5, y: -0.1 }, SCREEN));
  });

  it('turns the head around the model position, not the screen middle', () => {
    const p = pose({ positionX: 0.5, positionY: 0, size: -100, rotation: 90 });
    // Unrotated the head is 108 px straight above the model position; turned
    // 90° clockwise it's 108 px to the right of it.
    const origin = vtsToPixel({ x: 0.5, y: 0 }, SCREEN);
    close(headPosition(p, calibration, SCREEN), { x: origin.x + 108, y: origin.y });
  });
});

describe('fallbackAim / aimTarget', () => {
  it('reads fractions, and percentages as fractions', () => {
    close(fallbackAim({ x: 0.5, y: 0.35 }, SCREEN), { x: 960, y: 378 });
    close(fallbackAim({ x: 25, y: 50 }, SCREEN), { x: 480, y: 540 });
    close(fallbackAim({ x: Number.NaN, y: -3 }, SCREEN), { x: 960, y: 0 });
  });

  it('aims at the fallback until the model is calibrated', () => {
    const aim = { x: 0.5, y: 0.35 };
    const loose = aimTarget(null, null, aim, SCREEN);
    expect(loose).toEqual({ point: { x: 960, y: 378 }, scale: 1, calibrated: false });

    const uncalibrated = aimTarget(pose({ size: 100 }), undefined, aim, SCREEN);
    expect(uncalibrated.calibrated).toBe(false);
    expect(uncalibrated.point).toEqual({ x: 960, y: 378 });
    expect(uncalibrated.scale).toBeCloseTo(1.55, 6);

    const calibrated = aimTarget(
      pose({ size: -100 }),
      { min: { x: 0, y: -0.2 }, max: { x: 0, y: -0.2 } },
      aim,
      SCREEN,
    );
    expect(calibrated.calibrated).toBe(true);
    close(calibrated.point, { x: 960, y: 432 });
  });
});

describe('pickFromLeft', () => {
  it('honours a fixed side', () => {
    expect(pickFromLeft('left', 1900, 1920, () => 0.99)).toBe(true);
    expect(pickFromLeft('right', 10, 1920, () => 0)).toBe(false);
  });

  it('favours the side away from the head', () => {
    const count = (headX: number) => {
      let left = 0;
      for (let i = 0; i < 100; i += 1) if (pickFromLeft('both', headX, 1920, () => i / 100)) left += 1;
      return left;
    };
    expect(count(1700)).toBeGreaterThan(60);
    expect(count(220)).toBeLessThan(40);
    expect(count(960)).toBe(50);
  });
});

describe('planThrow / pathPoint', () => {
  const target = { x: 1400, y: 400 };
  const base = { target, screen: SCREEN, sizePx: 100, arc: 35, throwMs: 600 };

  it('starts just off the chosen side and ends on the target', () => {
    const plan = planThrow({ ...base, side: 'left', rand: sequence(0.5) });
    expect(plan.fromLeft).toBe(true);
    expect(plan.start.x).toBe(-100);
    close(pathPoint(plan, target, 0), plan.start);
    close(pathPoint(plan, target, 1), { x: target.x + plan.jitter.x, y: target.y + plan.jitter.y });

    const right = planThrow({ ...base, side: 'right', rand: sequence(0.5) });
    expect(right.start.x).toBe(1920 + 100);
  });

  it('keeps the start on screen vertically and the time near throwMs', () => {
    for (const r of [0, 0.25, 0.75, 0.999]) {
      const plan = planThrow({ ...base, side: 'both', rand: sequence(r) });
      expect(plan.start.y).toBeGreaterThanOrEqual(1080 * 0.05);
      expect(plan.start.y).toBeLessThanOrEqual(1080 * 0.95);
      expect(plan.durationMs).toBeGreaterThanOrEqual(540);
      expect(plan.durationMs).toBeLessThanOrEqual(660);
      expect(Math.abs(plan.jitter.x)).toBeLessThanOrEqual(30);
    }
  });

  it('arcs above the straight line, and not at all with arc 0', () => {
    const plan = planThrow({ ...base, side: 'left', rand: sequence(0.5) });
    const end = { x: target.x + plan.jitter.x, y: target.y + plan.jitter.y };
    const mid = pathPoint(plan, target, 0.5);
    expect(mid.y).toBeLessThan((plan.start.y + end.y) / 2 - 50);

    const flat = planThrow({ ...base, arc: 0, side: 'left', rand: sequence(0.5) });
    const flatEnd = { x: target.x + flat.jitter.x, y: target.y + flat.jitter.y };
    expect(pathPoint(flat, target, 0.5).y).toBeCloseTo((flat.start.y + flatEnd.y) / 2, 6);
  });

  it('follows a target that moves mid-flight', () => {
    const plan = planThrow({ ...base, side: 'left', rand: sequence(0.5) });
    const moved = { x: 600, y: 700 };
    close(pathPoint(plan, moved, 1), { x: 600 + plan.jitter.x, y: 700 + plan.jitter.y });
  });

  it('reports the travel direction at the hit', () => {
    const plan = planThrow({ ...base, arc: 0, side: 'left', rand: sequence(0.5) });
    const dir = pathDirection(plan, target, 1);
    expect(dir.x).toBeGreaterThan(0);
  });
});

describe('bounce', () => {
  it('knocks the item back the way it came and up, then gravity wins', () => {
    const body = bounceOff({ x: 1000, y: 400 }, { x: 5, y: 1 }, 30, SCREEN, sequence(0.5));
    expect(body.vx).toBeLessThan(0);
    expect(body.vy).toBeLessThan(0);
    expect(body.angle).toBe(30);

    const fromRight = bounceOff({ x: 1000, y: 400 }, { x: -5, y: 1 }, 0, SCREEN, sequence(0.5));
    expect(fromRight.vx).toBeGreaterThan(0);

    let b = body;
    for (let i = 0; i < 60; i += 1) b = stepBody(b, 1 / 60, SCREEN);
    expect(b.vy).toBeGreaterThan(0);
    expect(b.x).toBeLessThan(1000);
  });

  it('is gone once it falls off the screen', () => {
    let b = bounceOff({ x: 960, y: 500 }, { x: 1, y: 0 }, 0, SCREEN, sequence(0.5));
    let frames = 0;
    while (!bodyGone(b, 100, SCREEN) && frames < 600) {
      b = stepBody(b, 1 / 60, SCREEN);
      frames += 1;
    }
    expect(frames).toBeLessThan(180);
  });

  it('fades out after half a second', () => {
    expect(bounceOpacity(0)).toBe(1);
    expect(bounceOpacity(499)).toBe(1);
    expect(bounceOpacity(850)).toBeCloseTo(0.5, 6);
    expect(bounceOpacity(5000)).toBe(0);
  });
});

describe('flinch', () => {
  const ranges = {
    FaceAngleX: { min: -30, max: 30 },
    FaceAngleZ: { min: -90, max: 90 },
    FacePositionX: { min: -10, max: 10 },
    EyeOpenLeft: { min: 0, max: 1 },
  };
  const value = (values: { id: string; value: number }[], id: string) =>
    values.find((entry) => entry.id === id)?.value;

  it('pushes the head the way the item travelled', () => {
    const fromLeft = flinchValues({ fromLeft: true, down: 0, strength: 0.5 }, ranges, 1, false);
    expect(value(fromLeft, 'FaceAngleX')).toBe(15);
    expect(value(fromLeft, 'FaceAngleZ')).toBe(45);
    expect(value(fromLeft, 'FacePositionX')).toBe(5);
    expect(value(fromLeft, 'FaceAngleY')).toBe(0);
    expect(value(fromLeft, 'EyeOpenLeft')).toBeUndefined();

    const fromRight = flinchValues({ fromLeft: false, down: 0, strength: 0.5 }, ranges, 1, false);
    expect(value(fromRight, 'FaceAngleX')).toBe(-15);
  });

  it('pushes down for a falling item, up for a rising one, gentler than sideways', () => {
    // FaceAngleY isn't in the ranges, so it falls back to ±30.
    const falling = flinchValues({ fromLeft: true, down: 1, strength: 1 }, ranges, 1, false);
    expect(value(falling, 'FaceAngleY')).toBe(-15);
    const rising = flinchValues({ fromLeft: true, down: -0.5, strength: 1 }, ranges, 1, false);
    expect(value(rising, 'FaceAngleY')).toBe(7.5);
  });

  it('shuts the eyes when asked, whatever the strength', () => {
    const values = flinchValues({ fromLeft: true, down: 0, strength: 0 }, ranges, 1, true);
    expect(value(values, 'EyeOpenLeft')).toBe(-1);
    expect(value(values, 'EyeOpenRight')).toBe(-1);
  });

  it('fades to exactly zero', () => {
    expect(flinchWeight(0, 1000)).toBe(1);
    expect(flinchWeight(250, 1000)).toBe(0.75);
    expect(flinchWeight(1000, 1000)).toBe(0);
    expect(flinchWeight(5000, 1000)).toBe(0);
    expect(flinchWeight(10, 0)).toBe(0);
    const values = flinchValues({ fromLeft: false, down: 0.7, strength: 1 }, ranges, 0, true);
    expect(values.every((entry) => Object.is(entry.value, 0))).toBe(true);
  });

  it('measures how steeply something heads down', () => {
    expect(downwardness({ x: 1, y: 0 })).toBe(0);
    expect(downwardness({ x: 0, y: 4 })).toBe(1);
    expect(downwardness({ x: 0, y: -4 })).toBe(-1);
    expect(downwardness({ x: 0, y: 0 })).toBe(0);
  });
});

describe('kept calibration pose', () => {
  it('reads back what the overlay stored', () => {
    const kept = { modelId: 'abc123', pose: pose({ positionX: 0.3, positionY: -0.4, rotation: 12, size: -20 }) };
    expect(parseKeptCalibrationPose(JSON.stringify(kept))).toEqual(kept);
  });

  it('ignores nothing, junk and broken records', () => {
    expect(parseKeptCalibrationPose(null)).toBeNull();
    expect(parseKeptCalibrationPose(undefined)).toBeNull();
    expect(parseKeptCalibrationPose('')).toBeNull();
    expect(parseKeptCalibrationPose('{not json')).toBeNull();
    expect(parseKeptCalibrationPose('42')).toBeNull();
    expect(parseKeptCalibrationPose(JSON.stringify({ modelId: '', pose: pose() }))).toBeNull();
    expect(parseKeptCalibrationPose(JSON.stringify({ modelId: 'a', pose: { positionX: 0 } }))).toBeNull();
    expect(
      parseKeptCalibrationPose(JSON.stringify({ modelId: 'a', pose: { ...pose(), size: 'big' } })),
    ).toBeNull();
    expect(parseKeptCalibrationPose('x'.repeat(5000))).toBeNull();
  });

  it('only treats the model as mid-calibration at its smallest or biggest', () => {
    expect(poseLooksCalibrating(pose({ size: -100 }))).toBe(true);
    expect(poseLooksCalibrating(pose({ size: 100 }))).toBe(true);
    expect(poseLooksCalibrating(pose({ size: 99.5 }))).toBe(true);
    expect(poseLooksCalibrating(pose({ size: -40 }))).toBe(false);
    expect(poseLooksCalibrating(pose({ size: 0 }))).toBe(false);
  });
});

describe('bonkInstanceId', () => {
  it('uses randomUUID when there is one', () => {
    expect(bonkInstanceId(() => '0b6f5c1e-1111-4222-8333-444455556666')).toBe(
      '0b6f5c1e-1111-4222-8333-444455556666',
    );
  });

  it('falls back to Math.random when randomUUID is missing or throws', () => {
    const id = bonkInstanceId(null, sequence(0.1, 0.9, 0.5, 0.25));
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const thrown = bonkInstanceId(() => {
      throw new Error('insecure context');
    });
    expect(thrown).toMatch(/^[0-9a-f]{32}$/);
  });

  it('gives a different id each time by default', () => {
    const ids = new Set(Array.from({ length: 50 }, () => bonkInstanceId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(64);
  });
});
