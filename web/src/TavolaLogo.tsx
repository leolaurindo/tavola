type TavolaLogoProps = {
  size?: number
}

export const TavolaLogo = ({ size = 22 }: TavolaLogoProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'block' }}
  >
    <rect
      x="1"
      y="1"
      width="62"
      height="62"
      rx="16"
      fill="var(--bg-elevated)"
      stroke="var(--border-strong)"
      strokeWidth="2"
    />
    <circle cx="32" cy="33" r="13.5" stroke="var(--accent)" strokeWidth="4" />
    <circle cx="32" cy="33" r="4.5" fill="var(--text)" />
    <circle
      cx="32"
      cy="13.5"
      r="6"
      fill="var(--provider-claude)"
      stroke="var(--bg-elevated)"
      strokeWidth="2.5"
    />
    <circle
      cx="48.9"
      cy="42.8"
      r="6"
      fill="var(--provider-codex)"
      stroke="var(--bg-elevated)"
      strokeWidth="2.5"
    />
    <circle
      cx="15.1"
      cy="42.8"
      r="6"
      fill="var(--provider-gemini)"
      stroke="var(--bg-elevated)"
      strokeWidth="2.5"
    />
  </svg>
)
