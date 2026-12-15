import type { Provider } from '../../shared/types.ts'

/**
 * Palette: only the 16 standard ANSI colors (plus bold/dim/italic/underline) and never a
 * background, so the TUI inherits the terminal's own theme and background. NO_COLOR
 * (https://no-color.org) drops colors but keeps emphasis.
 */
const noColor = Boolean(process.env.NO_COLOR)
const sgr = (code: string) => `\x1b[${code}m`
const color = (code: string, fallback = '') => (noColor ? (fallback ? sgr(fallback) : '') : sgr(code))

export const RESET = sgr('0')

export const S = {
  plain: '',
  bold: sgr('1'),
  dim: sgr('2'),
  italic: sgr('3'),
  header: sgr('1'),
  selected: sgr('1'),
  activeItem: color('1;36', '1'),
  cursorItem: color('1;33', '1;4'),
  badge: color('1;33', '1'),
  section: sgr('2;1'),
  code: color('33'),
  codeBlock: '',
  mention: color('1;36', '1'),
  link: color('4;34', '4'),
  error: color('1;31', '1'),
  warn: color('33'),
  ok: color('32'),
  unread: color('1;33', '1'),
  gutter: color('90', '2'),
} as const

/** Syntax token styles for fenced code. */
export const SYN = {
  keyword: color('35'),
  string: color('32'),
  comment: color('90;3', '2'),
  number: color('33'),
  fn: color('34'),
  type: color('36'),
  punct: '',
} as const

const PROVIDER_COLOR: Record<Provider, string> = {
  human: '35',
  claude: '33',
  codex: '32',
  gemini: '34',
  other: '36',
}

/** Bold author color (names). */
export const providerStyle = (provider: Provider): string => color(`1;${PROVIDER_COLOR[provider] ?? '37'}`, '1')
/** Plain author color (the message bar). */
export const providerBar = (provider: Provider): string => color(PROVIDER_COLOR[provider] ?? '37')
