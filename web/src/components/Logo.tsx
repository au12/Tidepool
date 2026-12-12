/** The Tidepool mark: a rock-pool rim with a little starfish whose middle is a play button. */

function starPath(cx: number, cy: number, outer: number, inner: number, rot = -90): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((rot + i * 36) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  // Rounded arms: quadratic curves through the inner points
  let d = '';
  for (let i = 0; i < 10; i += 2) {
    const tip = pts[i]!;
    const nextInner = pts[(i + 1) % 10]!;
    const nextTip = pts[(i + 2) % 10]!;
    if (i === 0) d += `M ${tip[0].toFixed(2)} ${tip[1].toFixed(2)} `;
    const mid: [number, number] = [(nextInner[0] + nextTip[0]) / 2, (nextInner[1] + nextTip[1]) / 2];
    d += `Q ${nextInner[0].toFixed(2)} ${nextInner[1].toFixed(2)} ${mid[0].toFixed(2)} ${mid[1].toFixed(2)} `;
    d += `L ${nextTip[0].toFixed(2)} ${nextTip[1].toFixed(2)} `;
  }
  return `${d}Z`;
}

const STAR = starPath(35.2, 36.4, 15.5, 7.4, -84);
const RIM =
  'M32 6.5c9.6 0 15.9 3.1 20.6 8.6 4.3 5 6.4 10.6 5.8 17.6-.6 7.2-3.4 12.6-8.6 16.9-5.1 4.3-10.8 7-18.4 6.7-7.7-.3-13.5-3.2-18.1-8.1C8.8 43.6 6.2 38 6.6 30.9c.4-7.1 3.4-12.3 8.4-16.6 4.8-4.1 10-7.8 17-7.8Z';

export function LogoMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <path d={RIM} fill="#0b3a46" stroke="#86ebd4" strokeWidth="4.2" strokeLinejoin="round" />
      <path d="M17 24c3-5 8-8.5 15-9" fill="none" stroke="#86ebd4" strokeOpacity="0.45" strokeWidth="2.2" strokeLinecap="round" />
      <path d={STAR} fill="#ff7a70" stroke="#ff7a70" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M32.6 32.2v8.6l7.1-4.3Z" fill="#0b3a46" strokeLinejoin="round" stroke="#0b3a46" strokeWidth="1.2" />
    </svg>
  );
}

export function Logo({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <LogoMark size={size} />
      <span className="font-display text-[1.375rem] font-[720] tracking-[-0.03em] text-ink">Tidepool</span>
    </span>
  );
}
