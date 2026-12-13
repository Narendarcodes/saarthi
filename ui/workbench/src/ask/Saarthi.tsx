/**
 * Saarthi, the review assistant (name confirmed by the owner 5 Dec 2026 20:45 IST).
 *
 * An animated cartoon mascot, not a human figure: a living NH kilometre stone (white body, yellow
 * cap, like the milestones along every national highway) with eyes, small arms and feet.
 * Inline SVG + CSS only: no images, no gradients, no emoji, no animation library.
 *
 * Motion (all CSS keyframes in styles.css, section "Saarthi mascot"):
 *  - idle:      gentle bob + breathing (body scale), periodic blink
 *  - look:      pupils follow the pointer (looks toward the user); rest pose looks at the composer
 *  - thinking:  speech bubble with three animated dots; eyes glance up
 *  - replying:  one small wave of the right arm and a hop when an answer lands
 *  - reading:   eyes scan left to right along a line (the question is being read)
 *  - searching: holds up a magnifying glass and moves it about (a review tool is running)
 *  - writing:   scribbles with a pencil, eyes down (the answer is streaming)
 * prefers-reduced-motion: every keyframe is switched off in CSS and pointer tracking is not attached.
 */
import {useEffect, useRef, useState, type CSSProperties} from 'react';

export type SaarthiState = 'idle' | 'reading' | 'searching' | 'thinking' | 'writing' | 'replying';

const INK = '#1C1B18';
const CAP = '#F2B705';
const BODY = '#FFFFFF';
const SHADE = '#ECE8DF';
const CHEEK = '#F4B8A4';

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** Pupil offset (SVG units) toward the pointer, clamped; rests looking down-left toward the composer. */
function useGaze(ref: React.RefObject<SVGSVGElement | null>, enabled: boolean, rest: {x: number; y: number}) {
  const [gaze, setGaze] = useState(rest);
  useEffect(() => {
    setGaze(rest);
    if (!enabled) return;
    let raf = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.45);
        const d = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, d / 220);
        setGaze({x: (dx / d) * 2.6 * k, y: (dy / d) * 2.2 * k});
      });
      clearTimeout(idle);
      idle = setTimeout(() => setGaze(rest), 2600);
    };
    window.addEventListener('pointermove', onMove, {passive: true});
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
      clearTimeout(idle);
    };
  }, [ref, enabled, rest.x, rest.y]);
  return gaze;
}

export function Saarthi({state = 'idle', size = 140, label = 'Saarthi assistant', bubble = true}: {
  state?: SaarthiState;
  size?: number;
  label?: string;
  /** Show the thinking speech bubble (off for tiny avatars, which use ThinkingDots beside them). */
  bubble?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const reduced = useReducedMotion();
  const busy = state === 'thinking' || state === 'reading' || state === 'searching' || state === 'writing';
  const rest = state === 'thinking' ? {x: 1.6, y: -1.8} : state === 'searching' ? {x: 2.2, y: 0.6} : state === 'writing' ? {x: 1.2, y: 2.2} : state === 'reading' ? {x: 0, y: 0.8} : {x: -0.6, y: 1.4};
  const gaze = useGaze(ref, !reduced && !busy, rest);
  // Each new 'replying' entry replays the wave once (key bump restarts the CSS animation).
  const [waveKey, setWaveKey] = useState(0);
  const prev = useRef(state);
  useEffect(() => {
    if (state === 'replying' && prev.current !== 'replying') setWaveKey(k => k + 1);
    prev.current = state;
  }, [state]);

  const eyes = {transform: `translate(${gaze.x.toFixed(2)}px, ${gaze.y.toFixed(2)}px)`} as CSSProperties;
  return (
    <svg
      ref={ref}
      className="hy-saarthi"
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 140 140"
      role="img"
      aria-label={busy ? `${label}, working` : label}
    >
      {/* ground shadow: flat ellipse, squashes as the body bobs */}
      <ellipse className="hy-saarthi__shadow" cx="66" cy="128" rx="30" ry="4.5" fill={INK} opacity=".12" />
      <g className="hy-saarthi__bob">
        <g className="hy-saarthi__hop" key={`hop-${waveKey}`}>
          {/* feet */}
          <rect x="44" y="114" width="16" height="10" rx="5" fill={INK} />
          <rect x="72" y="114" width="16" height="10" rx="5" fill={INK} />
          <g className="hy-saarthi__breathe">
            {/* left arm (resting) */}
            <g className="hy-saarthi__arm-l">
              <rect x="26" y="78" width="12" height="26" rx="6" fill={BODY} stroke={INK} strokeWidth="2.5" transform="rotate(14 32 80)" />
            </g>
            {/* right arm: waves once on reply */}
            <g className="hy-saarthi__arm-r" key={`arm-${waveKey}`}>
              <rect x="94" y="78" width="12" height="26" rx="6" fill={BODY} stroke={INK} strokeWidth="2.5" transform="rotate(-14 100 80)" />
              {/* props held in the right hand: shown only in their state (CSS) */}
              <g className="hy-saarthi__glass" aria-hidden="true">
                <line x1="105" y1="103" x2="110" y2="110" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
                <circle cx="114.5" cy="115.5" r="7.5" fill="#E8F1FB" stroke={INK} strokeWidth="2.4" />
                <path d="M110.5 113 a4.5 4.5 0 0 1 3.5 -2.6" fill="none" stroke={BODY} strokeWidth="1.8" strokeLinecap="round" />
              </g>
              <g className="hy-saarthi__pencil" aria-hidden="true">
                <rect x="104" y="98" width="5" height="20" rx="1.2" fill={CAP} stroke={INK} strokeWidth="1.8" transform="rotate(32 106.5 108)" />
                <path d="M111.3 115.6 l3.6 4.4 l-5.2 -1.2 Z" fill={INK} />
              </g>
            </g>
            {/* body: kilometre-stone silhouette */}
            <path d="M36 106 V62 a30 30 0 0 1 60 0 V106 q0 12 -12 12 H48 q-12 0 -12 -12 Z" fill={BODY} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            {/* yellow cap (top of an NH milestone) */}
            <path d="M37.3 60 a28.7 28.7 0 0 1 57.4 0 Z" fill={CAP} />
            <path d="M36 62 a30 30 0 0 1 60 0" fill="none" stroke={INK} strokeWidth="2.5" />
            <line x1="37" y1="61" x2="95" y2="61" stroke={INK} strokeWidth="2.5" />
            {/* cap highlight: flat shape, not a gradient */}
            <path d="M50 44 a20 20 0 0 1 14 -9" fill="none" stroke={BODY} strokeWidth="3" strokeLinecap="round" opacity=".7" />
            {/* side shade on the body */}
            <path d="M86 64 H94.7 V106 q0 9.5 -8.7 10.8 Z" fill={SHADE} />
            {/* face */}
            <g className="hy-saarthi__face">
              <g className="hy-saarthi__eyes">
                <ellipse cx="55" cy="76" rx="7" ry="8" fill={BODY} stroke={INK} strokeWidth="2" />
                <ellipse cx="77" cy="76" rx="7" ry="8" fill={BODY} stroke={INK} strokeWidth="2" />
                <g className="hy-saarthi__scan"><g className="hy-saarthi__pupils" style={eyes}>
                  <circle cx="55" cy="77" r="3.6" fill={INK} />
                  <circle cx="77" cy="77" r="3.6" fill={INK} />
                  <circle cx="56.3" cy="75.6" r="1.1" fill={BODY} />
                  <circle cx="78.3" cy="75.6" r="1.1" fill={BODY} />
                </g></g>
                {/* eyelids: scaleY 0 -> 1 on blink */}
                <rect className="hy-saarthi__lid" x="47" y="67" width="16" height="17" rx="7" fill={BODY} stroke={INK} strokeWidth="2" />
                <rect className="hy-saarthi__lid" x="69" y="67" width="16" height="17" rx="7" fill={BODY} stroke={INK} strokeWidth="2" />
              </g>
              <ellipse cx="47" cy="88" rx="4" ry="2.4" fill={CHEEK} />
              <ellipse cx="85" cy="88" rx="4" ry="2.4" fill={CHEEK} />
              <path className="hy-saarthi__mouth" d="M60 89 q6 5.5 12 0" fill="none" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
            </g>
            {/* name on the milestone (owner 5 Dec 21:24: SAARTHI, not the highway number) */}
            <text x="66" y="107" textAnchor="middle" fontFamily="'Geist Mono', ui-monospace, monospace" fontSize="8.6" fontWeight="600" fill={INK} letterSpacing=".06em">SAARTHI</text>
          </g>
        </g>
      </g>
      {/* thinking bubble with animated dots */}
      {bubble ? (
        <g className="hy-saarthi__bubble" aria-hidden="true">
          <circle cx="101" cy="34" r="2.6" fill={BODY} stroke={INK} strokeWidth="1.6" />
          <rect x="102" y="10" width="34" height="18" rx="9" fill={BODY} stroke={INK} strokeWidth="1.8" />
          <circle className="hy-saarthi__dot" cx="111" cy="19" r="2.4" fill={INK} />
          <circle className="hy-saarthi__dot" cx="119" cy="19" r="2.4" fill={INK} />
          <circle className="hy-saarthi__dot" cx="127" cy="19" r="2.4" fill={INK} />
        </g>
      ) : null}
    </svg>
  );
}

/** Three animated dots shown while Saarthi works or streams (static under reduced motion). */
export function ThinkingDots({label = 'Working'}: {label?: string}) {
  return (
    <span className="hy-dots" role="status" aria-label={label}>
      <i />
      <i />
      <i />
    </span>
  );
}
