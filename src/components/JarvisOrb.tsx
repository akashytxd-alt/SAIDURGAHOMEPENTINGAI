import React from 'react';
import { Loader2, Mic, Sparkles, Square, Volume2 } from 'lucide-react';

export type JarvisOrbState = 'idle' | 'listening' | 'thinking' | 'processing' | 'speaking';

interface JarvisOrbProps {
  state: JarvisOrbState;
  size?: 'sm' | 'md' | 'lg';
  accent?: 'blue' | 'gold' | 'rose';
  onClick?: () => void;
  ariaLabel?: string;
}

export const JarvisOrb: React.FC<JarvisOrbProps> = ({
  state,
  size = 'lg',
  accent = 'blue',
  onClick,
  ariaLabel = 'Activate JARVIS microphone',
}) => {
  const dims =
    size === 'sm'
      ? 'w-12 h-12'
      : size === 'md'
        ? 'w-24 h-24'
        : 'w-44 h-44 sm:w-52 sm:h-52';

  const coreDims =
    size === 'sm'
      ? 'w-9 h-9'
      : size === 'md'
        ? 'w-16 h-16'
        : 'w-24 h-24 sm:w-28 sm:h-28';

  const iconSize = size === 'sm' ? 'w-4 h-4' : size === 'md' ? 'w-6 h-6' : 'w-9 h-9';

  const active = state !== 'idle';
  const isRose = accent === 'rose';
  const isGold = accent === 'gold';
  const primaryHex = isRose ? '#E89B93' : isGold ? '#D4AF57' : '#38BDF8';
  const secondaryHex = isRose ? '#F6C4BE' : isGold ? '#EDD699' : '#0EA5E9';

  const haloClass =
    state === 'listening'
      ? isRose
        ? 'jarvis-pulse bg-[radial-gradient(circle,rgba(232,155,147,0.38)_0%,rgba(232,155,147,0.08)_55%,transparent_72%)] opacity-100'
        : isGold
          ? 'jarvis-pulse bg-[radial-gradient(circle,rgba(212,175,87,0.38)_0%,rgba(212,175,87,0.08)_55%,transparent_72%)] opacity-100'
          : 'jarvis-pulse bg-[radial-gradient(circle,rgba(56,189,248,0.42)_0%,rgba(14,165,233,0.12)_55%,transparent_74%)] opacity-100'
      : state === 'thinking' || state === 'processing'
        ? isRose
          ? 'jarvis-pulse bg-[radial-gradient(circle,rgba(232,155,147,0.3)_0%,transparent_72%)] opacity-100'
          : 'jarvis-pulse bg-[radial-gradient(circle,rgba(56,189,248,0.32)_0%,rgba(14,165,233,0.08)_55%,transparent_72%)] opacity-100'
        : state === 'speaking'
          ? 'jarvis-pulse bg-[radial-gradient(circle,rgba(34,197,94,0.32)_0%,rgba(56,189,248,0.1)_55%,transparent_72%)] opacity-100'
          : isRose
            ? 'bg-[radial-gradient(circle,rgba(232,155,147,0.22)_0%,transparent_70%)] opacity-75 group-hover:opacity-100'
            : isGold
              ? 'bg-[radial-gradient(circle,rgba(212,175,87,0.2)_0%,transparent_70%)] opacity-70 group-hover:opacity-100'
              : 'bg-[radial-gradient(circle,rgba(56,189,248,0.26)_0%,rgba(14,165,233,0.06)_55%,transparent_72%)] opacity-85 group-hover:opacity-100';

  const coreStateClass =
    state === 'listening'
      ? isRose
        ? 'bg-[#E89B93] text-[#081426] border-[#F6C4BE] shadow-[0_0_36px_rgba(232,155,147,0.5)]'
        : isGold
          ? 'bg-[#D4AF57] text-[#081426] border-[#EDD699] shadow-[0_0_36px_rgba(212,175,87,0.5)]'
          : 'bg-[#0EA5E9] text-[#050D1A] border-[#7DD3FC] shadow-[0_0_40px_rgba(56,189,248,0.58)]'
      : state === 'speaking'
        ? 'bg-[#0B2336] text-[#22C55E] border-[#22C55E]/75 shadow-[0_0_28px_rgba(34,197,94,0.34)]'
        : state === 'thinking' || state === 'processing'
          ? isRose
            ? 'bg-[#11243B] text-[#F6C4BE] border-[#E89B93]/85 shadow-[0_0_24px_rgba(232,155,147,0.28)]'
            : 'bg-[#0C2442] text-[#7DD3FC] border-[#38BDF8]/85 shadow-[0_0_28px_rgba(56,189,248,0.34)]'
          : isRose
            ? 'bg-[#11243B] text-[#E89B93] border-[#E89B93]/45 group-hover:border-[#E89B93] group-hover:bg-[#1B2D47]'
            : isGold
              ? 'bg-[#11243B] text-[#D4AF57] border-[#D4AF57]/45 group-hover:border-[#D4AF57] group-hover:bg-[#162E4B]'
              : 'bg-[#0B1E38] text-[#38BDF8] border-[#38BDF8]/55 shadow-[0_0_24px_rgba(56,189,248,0.2)] group-hover:border-[#7DD3FC] group-hover:bg-[#102A4C]';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={`group relative inline-flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] focus-visible:ring-offset-2 focus-visible:ring-offset-[#081426] transition-transform duration-200 active:scale-95 cursor-pointer ${dims}`}
    >
      {/* Ambient radial halo */}
      <span aria-hidden="true" className={`absolute inset-0 rounded-full transition-opacity duration-300 ${haloClass}`} />

      {/* Outer orbital precision ring */}
      <svg
        aria-hidden="true"
        viewBox="0 0 200 200"
        className={`absolute inset-0 w-full h-full ${active ? 'jarvis-ring-slow' : ''}`}
      >
        <circle
          cx="100"
          cy="100"
          r="92"
          fill="none"
          stroke={state === 'speaking' ? '#22C55E' : primaryHex}
          strokeOpacity={active ? '0.82' : '0.45'}
          strokeWidth={size === 'sm' ? '2.5' : '1.6'}
          strokeDasharray="34 12 8 12"
        />
        <circle
          cx="100"
          cy="100"
          r="80"
          fill="none"
          stroke={secondaryHex}
          strokeOpacity={active ? '0.35' : '0.2'}
          strokeWidth="1"
        />
      </svg>

      {/* Inner counter-rotating arc ring */}
      {size !== 'sm' && (
        <svg
          aria-hidden="true"
          viewBox="0 0 200 200"
          className={`absolute inset-0 w-full h-full ${active ? 'jarvis-ring-reverse' : ''}`}
        >
          <circle
            cx="100"
            cy="100"
            r="67"
            fill="none"
            stroke={state === 'speaking' ? '#4ADE80' : primaryHex}
            strokeOpacity={active ? '0.9' : '0.52'}
            strokeWidth="2.2"
            strokeDasharray="64 34 22 72"
          />
          <circle
            cx="100"
            cy="100"
            r="56"
            fill="none"
            stroke={secondaryHex}
            strokeOpacity={active ? '0.45' : '0.18'}
            strokeWidth="1"
            strokeDasharray="6 8"
          />
        </svg>
      )}

      {/* Metallic arc-reactor core button */}
      <span
        className={`relative z-10 flex items-center justify-center rounded-full border transition-all duration-200 ${coreDims} ${coreStateClass}`}
      >
        {state === 'listening' && size === 'lg' ? (
          <span className="flex items-center gap-1 h-8" aria-hidden="true">
            {[0, 120, 240, 160, 60].map((delay, i) => (
              <span
                key={i}
                style={{ animationDelay: `${delay}ms` }}
                className="jarvis-bar w-1.5 h-full rounded-full bg-[#050D1A]"
              />
            ))}
          </span>
        ) : state === 'speaking' ? (
          <Volume2 className={iconSize} />
        ) : state === 'thinking' ? (
          <Sparkles className={`${iconSize} animate-pulse`} />
        ) : state === 'processing' ? (
          <Loader2 className={`${iconSize} animate-spin`} />
        ) : state === 'listening' ? (
          <Square className={iconSize} />
        ) : (
          <Mic className={iconSize} />
        )}
      </span>
    </button>
  );
};
