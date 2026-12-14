/** The Tidepool mark: the app icon itself (ocean bands deepening to navy, a lume-white play mark). */
export function LogoMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" aria-hidden="true" draggable={false} className={`shrink-0 rounded-[22%] ${className}`} />;
}

export function Logo({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark size={size} />
      <span className="font-display text-[1.375rem] font-[720] tracking-[-0.03em] text-ink">Tidepool</span>
    </span>
  );
}
