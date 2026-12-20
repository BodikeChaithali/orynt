import { useId } from "react";

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The Orynt mark, drawn as inline SVG so it can animate:
 *  - compass needles gently sway (always "searching" for direction)
 *  - a light arc scans around the ring
 *  - the orbit rotates, with a satellite travelling along it
 *  - a dashed outer ring counter-rotates
 *  - the code brackets breathe
 */
export function OryntMark({ size = 48, animated = true, glow = true }) {
  const uid = useId().replace(/:/g, ""); // unique gradient ids per instance
  const spin = animated && !reducedMotion();
  const ref = (n) => `url(#${n}-${uid})`;

  return (
    <svg
      width={size} height={size} viewBox="0 0 200 200" fill="none" aria-hidden="true"
      style={glow ? { filter: "drop-shadow(0 0 14px rgba(139,92,246,0.45))" } : undefined}
    >
      <defs>
        <linearGradient id={`ring-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8B5CF6" />
          <stop offset="0.55" stopColor="#3B82F6" />
          <stop offset="1" stopColor="#22D3EE" />
        </linearGradient>
        <linearGradient id={`orbit-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#3B82F6" />
          <stop offset="1" stopColor="#22D3EE" />
        </linearGradient>
        <linearGradient id={`n-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#22D3EE" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
        <linearGradient id={`w-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8B5CF6" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
        <linearGradient id={`e-${uid}`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0" stopColor="#22D3EE" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
      </defs>

      {/* outer dashed ring: counter-rotates */}
      <g>
        <circle cx="100" cy="100" r="86" stroke="rgba(139,92,246,0.35)" strokeWidth="1.2" strokeDasharray="2 7" />
        {spin && (
          <animateTransform attributeName="transform" type="rotate" from="360 100 100" to="0 100 100" dur="40s" repeatCount="indefinite" />
        )}
      </g>

      {/* compass needles (sway like a searching compass) */}
      <g>
        <path d="M100 8 L111 54 L89 54Z" fill={ref("n")} />
        <path d="M100 192 L111 146 L89 146Z" fill={ref("n")} />
        <path d="M8 100 L54 89 L54 111Z" fill={ref("w")} />
        <path d="M192 100 L146 89 L146 111Z" fill={ref("e")} />
        {spin && (
          <animateTransform
            attributeName="transform" type="rotate"
            values="-7 100 100;7 100 100;-7 100 100"
            keyTimes="0;0.5;1" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
            dur="7s" repeatCount="indefinite"
          />
        )}
      </g>

      {/* gradient ring + inner disc */}
      <circle cx="100" cy="100" r="58" stroke={ref("ring")} strokeWidth="13" />
      <circle cx="100" cy="100" r="51" fill="#080B18" />

      {/* light arc scanning around the ring */}
      <g>
        <circle cx="100" cy="100" r="58" stroke="#F8FAFC" strokeOpacity="0.6" strokeWidth="3.5"
          strokeLinecap="round" strokeDasharray="55 310" />
        {spin && (
          <animateTransform attributeName="transform" type="rotate" from="0 100 100" to="360 100 100" dur="5s" repeatCount="indefinite" />
        )}
      </g>

      {/* the orbit: rotates continuously, a satellite rides along it */}
      <g transform={spin ? undefined : "rotate(-28 100 100)"}>
        <ellipse cx="100" cy="100" rx="94" ry="30" stroke={ref("orbit")} strokeWidth="4" />
        <g transform={spin ? undefined : "translate(194 100)"}>
          <circle r="9" fill="#22D3EE" opacity="0.28" />
          <circle r="4.5" fill="#F8FAFC" />
          {spin && (
            <animateMotion dur="4.5s" repeatCount="indefinite"
              path="M6 100 A94 30 0 1 1 194 100 A94 30 0 1 1 6 100" />
          )}
        </g>
        {spin && (
          <animateTransform attributeName="transform" type="rotate" from="-28 100 100" to="332 100 100" dur="18s" repeatCount="indefinite" />
        )}
      </g>

      {/* code brackets </> */}
      <g stroke="#E0E7FF" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M82 84 L66 100 L82 116" />
        <path d="M118 84 L134 100 L118 116" />
        <path d="M106 80 L94 120" />
        {spin && <animate attributeName="opacity" values="1;0.6;1" dur="3.2s" repeatCount="indefinite" />}
      </g>
    </svg>
  );
}

/** "Orynt" wordmark with the little purple/blue cursor arrow from the brand artwork. */
export function Wordmark({ size = 22 }) {
  return (
    <span
      className="relative mr-[0.4em] inline-block font-bold leading-none tracking-tight text-white"
      style={{ fontSize: size }}
    >
      Orynt
      <svg
        className="absolute -right-[0.42em] -top-[0.14em] h-[0.46em] w-[0.46em]"
        viewBox="0 0 20 20" aria-hidden="true"
      >
        <path d="M18 2 L2 8.5 L8.5 11.5Z" fill="#8B5CF6" />
        <path d="M18 2 L8.5 11.5 L11.5 18Z" fill="#3B82F6" />
      </svg>
    </span>
  );
}

/** Mark + wordmark lockup used in headers. */
export default function Logo({ size = 28, text = true }) {
  return (
    <span className="inline-flex items-center gap-2">
      <OryntMark size={Math.round(size * 1.35)} glow={false} />
      {text && <Wordmark size={Math.round(size * 0.85)} />}
    </span>
  );
}