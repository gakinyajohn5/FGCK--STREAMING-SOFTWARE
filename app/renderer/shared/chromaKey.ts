/** WebGL green screen: any key colour, with strength, edge softness and spill removal. */
import type { Chroma } from '../../shared/scenes';

export const hexRgb = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

const VS = 'attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x+1.,1.-p.y)/2.;gl_Position=vec4(p,0.,1.);}';
const FS = `precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec3 k;uniform float s,e,d;
vec2 cc(vec3 c){return vec2(dot(c,vec3(-.169,-.331,.5)),dot(c,vec3(.5,-.419,-.081)));}
void main(){vec4 c=texture2D(t,v);float a=smoothstep(s,s+e+.001,distance(cc(c.rgb),cc(k)))*c.a;
vec2 kc=cc(k);vec2 n=kc/max(length(kc),.001);vec2 u=cc(c.rgb);float over=max(dot(u,n),0.)*d;
float y=dot(c.rgb,vec3(.299,.587,.114));u-=n*over;
vec3 o=clamp(vec3(y+1.402*u.y,y-.344*u.x-.714*u.y,y+1.772*u.x),0.,1.);gl_FragColor=vec4(o*a,a);}`;

export interface Keyer { canvas: HTMLCanvasElement; draw(src: TexImageSource, w: number, h: number, c: Chroma): void; dispose(): void }

/** Null when the computer cannot do WebGL; the caller then shows the plain picture. */
export function createKeyer(): Keyer | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true });
  if (!gl) return null;
  const prog = gl.createProgram()!;
  for (const [type, code] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, code); gl.compileShader(sh); gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
  const at = (n: string) => gl.getUniformLocation(prog, n);
  const u = { k: at('k'), s: at('s'), e: at('e'), d: at('d') };
  return {
    canvas,
    draw(src, w, h, c) {
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.uniform3f(u.k, ...hexRgb(c.color));
      gl.uniform1f(u.s, c.strength * 0.5); gl.uniform1f(u.e, c.edge * 0.25); gl.uniform1f(u.d, c.spill);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
