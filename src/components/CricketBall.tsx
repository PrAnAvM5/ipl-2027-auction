/** The drawn ball from the sign-in design: no photo, so it is sharp on any screen and free of image rights. */
export function CricketBall() {
  return (
    <svg viewBox="0 0 390 420" preserveAspectRatio="xMidYMin slice" role="img" aria-label="A red cricket ball under floodlights"
      style={{ position: "absolute", inset: "0 0 auto 0", width: "100%", height: 420 }}>
      <defs>
        <radialGradient id="ball" cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#E0443A" />
          <stop offset="45%" stopColor="#A3191A" />
          <stop offset="100%" stopColor="#2A0606" />
        </radialGradient>
        <radialGradient id="glow" cx="50%" cy="0%" r="70%">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="55%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="1" />
        </linearGradient>
        <clipPath id="clip"><circle cx="250" cy="190" r="190" /></clipPath>
      </defs>
      <rect width="390" height="420" fill="url(#glow)" />
      <g stroke="#fff" strokeOpacity="0.07">
        <line x1="40" y1="0" x2="250" y2="190" /><line x1="110" y1="0" x2="250" y2="190" /><line x1="390" y1="20" x2="250" y2="190" />
      </g>
      <circle cx="250" cy="190" r="190" fill="url(#ball)" />
      <g clipPath="url(#clip)" fill="none">
        <path d="M150 -10 C 205 90, 205 290, 150 400" stroke="#F3E6CF" strokeOpacity="0.85" strokeWidth="3" />
        <path d="M172 -10 C 227 90, 227 290, 172 400" stroke="#F3E6CF" strokeOpacity="0.85" strokeWidth="3" />
        <path d="M150 -10 C 205 90, 205 290, 150 400" stroke="#F3E6CF" strokeOpacity="0.75" strokeWidth="7" strokeDasharray="2 9" />
        <path d="M172 -10 C 227 90, 227 290, 172 400" stroke="#F3E6CF" strokeOpacity="0.75" strokeWidth="7" strokeDasharray="2 9" />
        <ellipse cx="200" cy="110" rx="70" ry="38" fill="#fff" fillOpacity="0.08" />
      </g>
      <rect width="390" height="420" fill="url(#fade)" />
    </svg>
  );
}
