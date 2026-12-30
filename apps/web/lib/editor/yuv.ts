import { VideoSample } from 'mediabunny';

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
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform ivec2 size;
out vec4 four;

float light(int x, int y) {
  vec3 c = texelFetch(picture, ivec2(x, y), 0).rgb;
  return (16.0 + 219.0 * dot(c, vec3(0.2126, 0.7152, 0.0722))) / 255.0;
}
vec2 colour(int x, int y) {
  vec3 c = texelFetch(picture, ivec2(x, y), 0).rgb + texelFetch(picture, ivec2(x + 1, y), 0).rgb
    + texelFetch(picture, ivec2(x, y + 1), 0).rgb + texelFetch(picture, ivec2(x + 1, y + 1), 0).rgb;
  c /= 4.0;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return (128.0 + 224.0 * vec2((c.b - l) / 1.8556, (c.r - l) / 1.5748)) / 255.0;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int x = at.x * 4;
  if (at.y < size.y) {
    four = vec4(light(x, at.y), light(x + 1, at.y), light(x + 2, at.y), light(x + 3, at.y));
  } else {
    int y = (at.y - size.y) * 2;
    four = vec4(colour(x, y), colour(x + 2, y));
  }
}`;

export class ToYuv {
  private readonly bytes: Uint8Array<ArrayBuffer>;

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly w: number,
    private readonly h: number,
  ) {
    this.bytes = new Uint8Array(w * h * 1.5);
  }

  /** Null when this browser can't: then the canvas goes to the encoder as it is. */
  static make(w: number, h: number): ToYuv | null {
    const canvas = new OffscreenCanvas(w / 4, h * 1.5);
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

    const texture = () => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    // Written to a texture of its own, so the canvas can't change the bytes.
    texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w / 4, h * 1.5);
    const target = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, w / 4, h * 1.5);
    texture();
    return new ToYuv(gl, w, h);
  }

  sample(canvas: OffscreenCanvas, timestamp: number, duration: number): VideoSample {
    const { gl, w, h, bytes } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w / 4, h * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost()) throw new Error('The graphics card was reset');
    return new VideoSample(bytes, {
      format: 'NV12',
      codedWidth: w,
      codedHeight: h,
      timestamp,
      duration,
      colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
    });
  }

  close(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
