import {useEffect, useRef, useState} from 'react';
import './halftone.css';

/**
 * Halftone dot-field background (brand only: Projects welcome hero and the Saarthi panel header / empty state;
 * never on work screens). Our own WebGL shader, inspired by Indian halftone backgrounds: a slow dot field whose dot
 * size follows a jaali lattice or a rangoli radial. Flat warm-neutral dots, a sparse blue accent, transparent surface,
 * no colour-gradient fills. Static under prefers-reduced-motion; pauses offscreen and when the tab is hidden;
 * device pixel ratio capped at 1.5; CSS dot-pattern fallback without WebGL. Decorative: aria-hidden, no pointer events.
 */
export type HalftoneMotif = 'jaali' | 'rangoli';

const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `precision mediump float;
uniform vec2 r;uniform float t;uniform float k;uniform float m;uniform float cell;
const vec3 DOT=vec3(0.545,0.506,0.443);const vec3 ACC=vec3(0.122,0.302,0.659);
float h(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453);}
float jaali(vec2 q){vec2 a=q/72.;float d=abs(sin(3.14159*(a.x+a.y)))*abs(sin(3.14159*(a.x-a.y)));
  float c=length(fract(a)-.5);return clamp(.65*d+.35*smoothstep(.5,.15,c)+.08*sin(t+a.x),0.,1.);}
float rangoli(vec2 q){vec2 c=q-r*vec2(.58,.72);float rr=length(c)/min(r.x,r.y);float th=atan(c.y,c.x);
  float petals=.5+.5*cos(8.*th+sin(rr*9.-t)*.6);float rings=.5+.5*cos(rr*26.-t*.8);
  return clamp(petals*rings*smoothstep(1.1,.2,rr)+.15*smoothstep(.9,0.,rr),0.,1.);}
void main(){vec2 q=gl_FragCoord.xy;vec2 id=floor(q/cell);vec2 c=(id+.5)*cell;
  float f=m<.5?jaali(c):rangoli(c);float rad=cell*.46*f*k;float d=length(q-c);
  float a=1.-smoothstep(rad-.75,rad+.75,d);if(rad<.6)a=0.;
  bool acc=h(id)>.975&&f>.7;float A=a*(acc?.55:.32);gl_FragColor=vec4((acc?ACC:DOT)*A,A);}`;

function useReducedMotion(): boolean {
  const [r, setR] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setR(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return r;
}

export function HalftoneShader({intensity = 1, motif = 'jaali', className}: {intensity?: number; motif?: HalftoneMotif; className?: string}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const reduced = useReducedMotion();
  const k = Math.max(0, Math.min(1.5, intensity));

  useEffect(() => {
    const cv = ref.current;
    const gl = cv?.getContext('webgl', {premultipliedAlpha: true, antialias: false, alpha: true});
    if (!cv || !gl) { setFallback(true); return; }
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram()!;
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { setFallback(true); return; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const u = (n: string) => gl.getUniformLocation(pr, n);
    const [uR, uT, uK, uM, uC] = ['r', 't', 'k', 'm', 'cell'].map(u);
    let dpr = 1;
    const size = () => {
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    };
    const draw = (ms: number) => {
      size();
      gl.uniform2f(uR, cv.width, cv.height); gl.uniform1f(uT, ms / 1000 * 0.25); gl.uniform1f(uK, k);
      gl.uniform1f(uM, motif === 'rangoli' ? 1 : 0); gl.uniform1f(uC, 11 * dpr);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    let raf = 0, visible = true;
    const loop = (ms: number) => { draw(ms); raf = requestAnimationFrame(loop); };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const sync = () => {
      const run = !reduced && visible && document.visibilityState === 'visible';
      if (run && !raf) raf = requestAnimationFrame(loop);
      if (!run) { stop(); draw(4000); }
    };
    const io = new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); sync(); });
    io.observe(cv);
    const ro = new ResizeObserver(() => { if (!raf) draw(4000); });
    ro.observe(cv);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => { stop(); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', sync); };
  }, [k, motif, reduced]);

  const cls = `hy-halftone${className ? ` ${className}` : ''}`;
  if (fallback) return <div className={`${cls} hy-halftone--css`} data-motif={motif} style={{opacity: Math.min(1, 0.5 * k)}} aria-hidden="true" />;
  return <canvas ref={ref} className={cls} data-motif={motif} aria-hidden="true" />;
}
