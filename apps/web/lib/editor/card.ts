/**
 * Changes every pixel of a picture on the graphics card. The program gets the
 * picture as `picture` and how many rows it has as `rows`, for it is upside
 * down there; `c` is the pixel, and it gives back `left`, its colour times how
 * solid it is.
 */

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;
const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform int rows;
out vec4 left;
`;

/** One number, a few that belong together, or a matrix of nine. */
export type Values = Record<string, number | readonly number[]>;

interface Card {
  gl: WebGL2RenderingContext;
  canvas: OffscreenCanvas;
  put(values: Values): void;
}

function makeCard(source: string): Card | null {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, HEAD + source],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  const at = new Map<string, WebGLUniformLocation | null>();
  const placeOf = (name: string) => {
    if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
    return at.get(name)!;
  };
  return {
    gl,
    canvas,
    put(values) {
      for (const [name, value] of Object.entries(values)) {
        const place = placeOf(name);
        if (typeof value === 'number') gl.uniform1f(place, value);
        else if (value.length === 2) gl.uniform2fv(place, value);
        else if (value.length === 3) gl.uniform3fv(place, value);
        else gl.uniformMatrix3fv(place, false, value);
      }
      gl.uniform1i(placeOf('rows'), canvas.height);
    },
  };
}

/** What changes a picture with that program; gives null when the graphics card can't, or was just reset. */
export function onCard(
  source: string,
): (from: OffscreenCanvas, values: Values) => OffscreenCanvas | null {
  /** Undefined until it is needed; null when there is none. */
  let card: Card | null | undefined;
  return (from, values) => {
    if (card === undefined) card = makeCard(source);
    if (!card) return null;
    const { gl, canvas } = card;
    const { width, height } = from;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    card.put(values);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Asking waits until it was really done: an export must not get an empty picture.
    if (gl.getError() === gl.NO_ERROR && !gl.isContextLost()) return canvas;
    // The next picture tries with a new one.
    card = undefined;
    return null;
  };
}
