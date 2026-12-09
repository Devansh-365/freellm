/** The FreeLLM mark: the same blue square as the landing page and docs. */
export function FreeLLMLogo({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 30 30"
      fill="none"
      role="img"
      aria-label="FreeLLM"
      className="shrink-0"
    >
      <rect width="30" height="30" fill="#0420e8" />
      <g
        transform="translate(6 6) scale(0.75)"
        stroke="#ffffff"
        strokeWidth="2.6"
        strokeLinecap="square"
      >
        <path d="M3 5c6 0 7 7 10 7M3 12h10M3 19c6 0 7-7 10-7" />
        <path d="M13 12h8" />
        <rect x="11" y="10" width="4" height="4" fill="#ffffff" stroke="none" />
      </g>
    </svg>
  );
}
