import { VideoSample } from 'mediabunny';
import type { Halves } from './clear';

/**
 * Turns a drawn frame into the colours normal video has (BT.709, limited
 * range). Given a canvas as it is, some encoders write full-range video, which
 * not every app shows with the right contrast. Done on the graphics card,
 * because it is millions of pixels for every frame.
 */

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

/**
 * Each pixel written holds four bytes of the result: first the brightness of
 * every pixel, row by row, then the two colour values of every 2 by 2 pixels.
 * A see-through one has those two apart, and then how solid every pixel is.
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform ivec2 size;
uniform bool clear;
out vec4 four;

float light(int x, int y) {
  vec3 c = texelFetch(picture, ivec2(x, y), 0).rgb;
  return (16.0 + 219.0 * dot(c, vec3(0.2126, 0.7152, 0.0722))) / 255.0;
}
vec2 colour(int x, int y) {
  vec4 a = texelFetch(picture, ivec2(x, y), 0);
  vec4 b = texelFetch(picture, ivec2(x + 1, y), 0);
  vec4 d = texelFetch(picture, ivec2(x, y + 1), 0);
  vec4 e = texelFetch(picture, ivec2(x + 1, y + 1), 0);
  // What can't be seen has no say in the colour.
  float all = a.a + b.a + d.a + e.a;
  vec3 c = all > 0.0 ? (a.rgb * a.a + b.rgb * b.a + d.rgb * d.a + e.rgb * e.a) / all : vec3(0.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return (128.0 + 224.0 * vec2((c.b - l) / 1.8556, (c.r - l) / 1.5748)) / 255.0;
}
float solid(int x, int y) {
  return texelFetch(picture, ivec2(x, y), 0).a;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int x = at.x * 4;
  if (at.y < size.y) {
    four = vec4(light(x, at.y), light(x + 1, at.y), light(x + 2, at.y), light(x + 3, at.y));
  } else if (clear) {
    int row = at.y - size.y;
    if (row >= size.y / 2) {
      int y = row - size.y / 2;
      four = vec4(solid(x, y), solid(x + 1, y), solid(x + 2, y), solid(x + 3, y));
      return;
    }
    // Two rows of one colour value fit in a row here.
    bool second = row >= size.y / 4;
    int n = (second ? row - size.y / 4 : row) * size.x + x;
    int cx = (n % (size.x / 2)) * 2;
    int cy = (n / (size.x / 2)) * 2;
    vec2 a = colour(cx, cy);
    vec2 b = colour(cx + 2, cy);
    vec2 c = colour(cx + 4, cy);
    vec2 d = colour(cx + 6, cy);
    four = second ? vec4(a.y, b.y, c.y, d.y) : vec4(a.x, b.x, c.x, d.x);
  } else {
    int y = (at.y - size.y) * 2;
    four = vec4(colour(x, y), colour(x + 2, y));
  }
}`;

const NORMAL = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
} as const;

export class ToYuv {
  private readonly bytes: Uint8Array<ArrayBuffer>;
  /** A grey picture: how solid every pixel is, and no colour. */
  private readonly solid: Uint8Array<ArrayBuffer>;

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly w: number,
    private readonly h: number,
    clear: boolean,
  ) {
    this.bytes = new Uint8Array(w * h * (clear ? 2.5 : 1.5));
    this.solid = new Uint8Array(clear ? w * h * 1.5 : 0).fill(128);
  }

  /** Null when this browser can't: then the canvas goes to the encoder as it is. */
  static make(w: number, h: number, clear = false): ToYuv | null {
    const rows = h * (clear ? 2.5 : 1.5);
    const canvas = new OffscreenCanvas(w / 4, rows);
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.uniform2i(gl.getUniformLocation(program, 'size'), w, h);
    gl.uniform1i(gl.getUniformLocation(program, 'clear'), clear ? 1 : 0);

    const texture = () => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    // Written to a texture of its own, so the canvas can't change the bytes.
    texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w / 4, rows);
    const target = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, w / 4, rows);
    texture();
    return new ToYuv(gl, w, h, clear);
  }

  private read(canvas: OffscreenCanvas): Uint8Array<ArrayBuffer> {
    const { gl, w, bytes } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w / 4, bytes.length / w, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost()) throw new Error('The graphics card was reset');
    return bytes;
  }

  /** The two halves of a see-through frame; times in seconds. */
  halves(canvas: OffscreenCanvas, timestamp: number, duration: number): Halves {
    const { w, h } = this;
    const bytes = this.read(canvas);
    const colours = w * h * 1.5;
    this.solid.set(bytes.subarray(colours));
    const init = {
      format: 'I420' as const,
      codedWidth: w,
      codedHeight: h,
      timestamp: Math.round(timestamp * 1e6),
      duration: Math.round(duration * 1e6),
      colorSpace: NORMAL,
    };
    return {
      colour: new VideoFrame(bytes.subarray(0, colours), init),
      solid: new VideoFrame(this.solid, init),
    };
  }

  sample(canvas: OffscreenCanvas, timestamp: number, duration: number): VideoSample {
    const { w, h } = this;
    return new VideoSample(this.read(canvas), {
      format: 'NV12',
      codedWidth: w,
      codedHeight: h,
      timestamp,
      duration,
      colorSpace: NORMAL,
    });
  }

  close(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
