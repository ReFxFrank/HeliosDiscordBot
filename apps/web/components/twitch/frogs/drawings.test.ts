import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FROGS } from '@refx/shared';

/** Every frog that can come out of a box has a drawing, a silhouette and a Shiny. */

// The tests compile JSX the classic way (tsconfig's "preserve" is Next's to handle).
(globalThis as { React?: typeof React }).React = React;

const { FROG_DRAWINGS } = await import('./drawings');
const { FrogArt, FrogSilhouette } = await import('./frog-art');

describe.each(FROGS.map(({ id, name }) => [`#${id} ${name}`, id] as const))('%s', (_, id) => {
  it('has a drawing and a silhouette', () => {
    const drawing = FROG_DRAWINGS[id];
    expect(drawing).toBeDefined();
    expect(drawing!.shape.length).toBeGreaterThan(0);
    for (const path of drawing!.shape) expect(path).toMatch(/^M\s*-?[\d.]/);
    for (const markup of [
      renderToStaticMarkup(createElement(FrogArt, { id })),
      renderToStaticMarkup(createElement(FrogArt, { id, shiny: true })),
      renderToStaticMarkup(createElement(FrogSilhouette, { id, colour: '#dcc7a3' })),
    ]) {
      expect(markup).toContain('<path');
      expect(markup).not.toMatch(/NaN|undefined/);
    }
  });

  it('has Shiny colours of its own', () => {
    const { colours, shiny } = FROG_DRAWINGS[id]!;
    expect(Object.keys(shiny).sort()).toEqual(Object.keys(colours).sort());
    for (const colour of Object.values(shiny)) expect(colour).toMatch(/^#[0-9a-f]{3,8}$/i);
    expect(shiny.skin).not.toBe(colours.skin);
  });
});

it('has no drawing for a frog that does not exist', () => {
  const ids = new Set(FROGS.map((frog) => frog.id));
  expect(Object.keys(FROG_DRAWINGS).filter((id) => !ids.has(Number(id)))).toEqual([]);
});
