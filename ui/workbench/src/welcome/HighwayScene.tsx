/**
 * Projects welcome hero, v4 (owner 5 Dec 2026 ~20:50 IST): a SIDE view instead of the top-down
 * aerial, after the owner's reference (pin 1107181889671149783, a side-profile truck "scroll
 * animation" with big type behind it and a speed readout).
 *
 * One inline SVG, flat colours only (no gradients, no images, no emoji). A container truck holds
 * its place while the world scrolls past in parallax layers (hills, NH kilometre stones, lamp
 * posts, crash barrier, lane dashes); wheels turn, the cab rides on its suspension, and a car
 * overtakes in the far lane now and then. Purely decorative: the chainage readout runs along the
 * NH-753B extent (116+670 to 172+900, Schedule B) but is animation, not data.
 * Reduced motion: CSS pauses every layer and the readout stays still.
 */
import {useEffect, useState} from 'react';

const W = 1280;
const H = 540;
const ROAD_Y = 440; // top of the asphalt
const INK = '#1C1B18';
const ASPHALT = '#2B2A27';
const VERGE = '#CFC6B4';
const SKY = '#F3F0EA';
const HILL = '#E2DCCF';
const HILL2 = '#D6CEBD';
const CAP = '#F2B705';

const START_M = 116_670;
const END_M = 172_900;
const SPEED_KMH = 62;

function km(m: number): string {
  const k = Math.floor(m / 1000);
  return `${k}+${String(Math.floor(m % 1000)).padStart(3, '0')}`;
}

function useReducedMotion(): boolean {
  const [r, setR] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setR(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return r;
}

/** Decorative chainage readout ticking at the truck's speed along the corridor extent. */
function useChainage(paused: boolean): number {
  const [m, setM] = useState(148_250);
  useEffect(() => {
    if (paused) return;
    const mps = (SPEED_KMH * 1000) / 3600;
    const id = setInterval(() => setM(x => (x + mps * 0.25 > END_M ? START_M : x + mps * 0.25)), 250);
    return () => clearInterval(id);
  }, [paused]);
  return m;
}

/** A tile repeated twice so translateX(-width) loops seamlessly. */
function Loop({width, className, children}: {width: number; className: string; children: React.ReactNode}) {
  return (
    <g className={`hy-hw2__loop ${className}`} style={{['--w' as string]: `${-width}px`}}>
      <g>{children}</g>
      <g transform={`translate(${width} 0)`}>{children}</g>
    </g>
  );
}

function Hills() {
  return (
    <>
      <path d={`M0 300 C120 262 210 276 320 250 C430 224 520 268 640 262 C760 256 840 226 960 240 C1080 254 1170 282 1280 300 V372 H0 Z`} fill={HILL} />
      <path d={`M0 318 C140 296 260 308 380 292 C520 274 600 300 760 296 C900 292 1000 278 1120 290 C1200 298 1250 310 1280 318 V372 H0 Z`} fill={HILL2} />
    </>
  );
}

function Trees() {
  const xs = [40, 190, 260, 470, 610, 700, 900, 1010, 1180];
  return (
    <>
      {xs.map((x, i) => {
        const s = 0.7 + ((i * 37) % 10) / 20;
        return (
          <g key={x} transform={`translate(${x} ${ROAD_Y - 22}) scale(${s})`}>
            <rect x="-2" y="-18" width="4" height="22" fill="#8C8170" />
            <ellipse cx="0" cy="-30" rx="18" ry="20" fill="#B9B09C" />
            <ellipse cx="-8" cy="-22" rx="11" ry="10" fill="#ADA38E" />
          </g>
        );
      })}
    </>
  );
}

/** Roadside furniture: lamp posts, NH kilometre stones and the W-beam crash barrier. */
function Roadside() {
  return (
    <>
      {/* crash barrier */}
      <rect x="0" y={ROAD_Y - 22} width={W} height="7" fill="#BDB8AE" />
      <rect x="0" y={ROAD_Y - 19} width={W} height="1.5" fill="#9E998F" />
      {Array.from({length: 16}, (_, i) => (
        <rect key={i} x={i * 80 + 10} y={ROAD_Y - 22} width="4" height="22" fill="#8F8A80" />
      ))}
      {/* lamp posts */}
      {[120, 760].map(x => (
        <g key={x}>
          <rect x={x} y={ROAD_Y - 168} width="5" height="168" fill="#6E6A62" />
          <path d={`M${x + 2.5} ${ROAD_Y - 166} q0 -10 22 -12 h18`} fill="none" stroke="#6E6A62" strokeWidth="4" strokeLinecap="round" />
          <rect x={x + 34} y={ROAD_Y - 182} width="22" height="7" rx="3" fill="#4C4943" />
        </g>
      ))}
      {/* NH kilometre stones (yellow cap, white body) */}
      {[420, 1080].map(x => (
        <g key={x} transform={`translate(${x} ${ROAD_Y - 2})`}>
          <path d="M-13 0 V-30 a13 13 0 0 1 26 0 V0 Z" fill="#FFFFFF" stroke={INK} strokeWidth="1.5" />
          <path d="M-12.3 -31 a12.3 12.3 0 0 1 24.6 0 Z" fill={CAP} />
          <rect x="-8" y="-24" width="16" height="2" fill={INK} opacity=".6" />
          <rect x="-6" y="-17" width="12" height="2" fill={INK} opacity=".6" />
        </g>
      ))}
    </>
  );
}

function LaneDashes({y}: {y: number}) {
  return (
    <>
      {Array.from({length: 8}, (_, i) => (
        <rect key={i} x={i * 160} y={y} width="80" height="4" fill="#E8E3D8" />
      ))}
    </>
  );
}

function Wheel({cx, cy, r = 21}: {cx: number; cy: number; r?: number}) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#151412" />
      <circle cx={cx} cy={cy} r={r * 0.62} fill="#8E8B85" />
      <g className="hy-hw2__spin">
        <circle cx={cx} cy={cy} r={r * 0.62} fill="none" stroke="#5F5C56" strokeWidth="1.5" />
        {Array.from({length: 8}, (_, i) => {
          const a = (i * Math.PI) / 4;
          return <circle key={i} cx={cx + Math.cos(a) * r * 0.42} cy={cy + Math.sin(a) * r * 0.42} r={r * 0.07} fill="#3A3833" />;
        })}
        <rect x={cx - r * 0.55} y={cy - 1} width={r * 0.3} height="2" fill="#5F5C56" />
      </g>
      <circle cx={cx} cy={cy} r={r * 0.2} fill="#3A3833" />
    </g>
  );
}

/** Side-profile container truck, facing right. Origin = rear of the trailer at road level. */
function Truck() {
  const base = 0;
  const rib = Array.from({length: 26}, (_, i) => i);
  return (
    <g>
      {/* trailer: 40 ft container on a skeletal chassis */}
      <rect x="0" y={base - 160} width="420" height="118" fill="#D9D7D2" stroke="#A9A6A0" strokeWidth="1.5" />
      {rib.map(i => (
        <rect key={i} x={10 + i * 15.6} y={base - 156} width="6" height="110" fill="#C7C4BE" />
      ))}
      <rect x="0" y={base - 160} width="420" height="6" fill="#BAB7B0" />
      <rect x="0" y={base - 48} width="420" height="6" fill="#BAB7B0" />
      {/* rear doors + lock rods */}
      <rect x="0" y={base - 160} width="10" height="118" fill="#C2BFB8" />
      {[3, 7].map(x => <rect key={x} x={x} y={base - 156} width="1.5" height="110" fill="#8F8C86" />)}
      {/* corner castings */}
      {[[0, -160], [410, -160], [0, -50], [410, -50]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={base + y} width="10" height="8" fill="#8F8C86" />)}
      {/* chassis rail, landing legs, rear bumper and mudguards */}
      <rect x="0" y={base - 42} width="440" height="9" fill="#33312D" />
      <rect x="250" y={base - 33} width="6" height="22" fill="#4A4741" />
      <rect x="244" y={base - 13} width="18" height="4" fill="#4A4741" />
      <rect x="2" y={base - 33} width="40" height="5" fill="#3A3833" />
      <rect x="38" y={base - 40} width="132" height="10" rx="2" fill="#3A3833" />
      {/* cab (cab-over), facing right */}
      <path d={`M442 ${base - 34} V${base - 150} h66 q22 0 30 14 l18 54 q4 12 4 26 V${base - 34} Z`} fill={INK} />
      <path d={`M512 ${base - 140} h18 q8 0 11 8 l14 42 h-43 Z`} fill="#77736B" />
      <path d={`M512 ${base - 140} h18 q8 0 11 8 l14 42 h-43 Z`} fill="none" stroke="#2E2D29" strokeWidth="2" />
      <rect x="456" y={base - 140} width="44" height="48" rx="4" fill="#5B5852" />
      <rect x="460" y={base - 136} width="18" height="40" fill="#6C6962" />
      <rect x="505" y={base - 128} width="5" height="26" rx="2" fill="#2E2D29" />
      <rect x="503" y={base - 102} width="2.5" height="18" fill="#55524C" />
      <rect x="446" y={base - 88} width="114" height="2" fill="#2E2D29" />
      <rect x="478" y={base - 78} width="22" height="3" rx="1.5" fill="#55524C" />
      <rect x="540" y={base - 62} width="18" height="8" rx="2" fill="#F2EFE6" />
      <rect x="532" y={base - 44} width="34" height="12" rx="3" fill="#2A2926" />
      <rect x="452" y={base - 50} width="44" height="16" rx="4" fill="#3E3C37" />
      <rect x="444" y={base - 158} width="58" height="10" rx="4" fill="#2E2D29" />
      {/* wheels: trailer tandem axles, drive axle pair, steer axle */}
      <Wheel cx={64} cy={base - 21} />
      <Wheel cx={112} cy={base - 21} />
      <Wheel cx={160} cy={base - 21} />
      <Wheel cx={386} cy={base - 21} />
      <Wheel cx={432} cy={base - 21} />
      <Wheel cx={524} cy={base - 21} />
    </g>
  );
}

function Car() {
  return (
    <g>
      <path d="M0 -14 V-30 q0 -6 8 -8 l22 -4 l18 -16 q6 -4 14 -4 h46 q10 0 16 6 l18 18 h18 q10 0 12 10 V-14 Z" fill="#9C3B2E" />
      <path d="M52 -56 h22 v18 h-38 Z" fill="#E8E4DA" />
      <path d="M80 -56 h22 q6 0 10 4 l14 14 h-46 Z" fill="#E8E4DA" />
      <rect x="0" y="-18" width="172" height="4" fill="#7C2E24" />
      <Wheel cx={36} cy={-12} r={12} />
      <Wheel cx={136} cy={-12} r={12} />
    </g>
  );
}

export function HighwayScene({children}: {children?: React.ReactNode}) {
  const reduced = useReducedMotion();
  const m = useChainage(reduced);
  return (
    <div className="hy-hw2" role="img" aria-label="Side view of a container truck driving along a national highway">
      <svg className="hy-hw2__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <rect width={W} height={H} fill={SKY} />
        {/* big outlined type behind the scene, as in the reference */}
        <text x={W * 0.7} y={ROAD_Y - 96} textAnchor="middle" className="hy-hw2__type">NHAI</text>
        <g transform={`translate(0 ${ROAD_Y - 372})`}><Loop width={W} className="hy-hw2__l1"><Hills /></Loop></g>
        <Loop width={W} className="hy-hw2__l2"><Trees /></Loop>
        <Loop width={W} className="hy-hw2__l3"><Roadside /></Loop>
        {/* road */}
        <rect x="0" y={ROAD_Y} width={W} height={H - ROAD_Y} fill={ASPHALT} />
        <rect x="0" y={ROAD_Y} width={W} height="4" fill="#E8E3D8" />
        <rect x="0" y={H - 14} width={W} height="14" fill={VERGE} />
        <Loop width={W} className="hy-hw2__l4"><LaneDashes y={ROAD_Y + 42} /></Loop>
        {/* far-lane car overtakes now and then */}
        <g className="hy-hw2__car"><g transform={`translate(0 ${ROAD_Y + 34})`}><Car /></g></g>
        {/* truck: holds position, rides its suspension */}
        <g className="hy-hw2__truck-pos">
          <ellipse cx="350" cy={H - 26} rx="350" ry="7" fill={INK} opacity=".18" />
          <g className="hy-hw2__truck" transform={`translate(10 ${H - 26}) scale(1.2)`}><Truck /></g>
        </g>
      </svg>
      <div className="hy-hw2__readout" aria-hidden="true">
        <span>{SPEED_KMH} KM/H</span>
        <span>KM {km(m)}</span>
      </div>
      {children ? <div className="hy-hw2__content">{children}</div> : null}
    </div>
  );
}
