import type { Provider } from '../../shared/types.ts'

/** ANSI SGR palette. Honors NO_COLOR (https://no-color.org) by dropping colors but keeping emphasis. */
const noColor = Boolean(process.env.NO_COLOR)
const sgr = (code: string) => `\x1b[${code}m`
const color = (code: string) => (noColor ? '' : sgr(code))

export const RESET = sgr('0')

export const S = {
  plain: '',
  bold: sgr('1'),
  dim: sgr('2'),
  italic: sgr('3'),
  inverse: sgr('7'),
  header: noColor ? sgr('7') : sgr('1;38;5;255;48;5;24'),
  selected: noColor ? sgr('7') : sgr('48;5;237'),
  activeItem: noColor ? sgr('1;7') : sgr('1;38;5;255;48;5;24'),
  section: sgr('2;1'),
  code: color('38;5;180'),
  codeBlock: color('38;5;180'),
  mention: noColor ? sgr('1') : sgr('1;38;5;81'),
  link: color('4;38;5;75'),
  error: noColor ? sgr('1') : sgr('1;38;5;203'),
  warn: color('38;5;214'),
  ok: color('38;5;114'),
  unread: noColor ? sgr('1') : sgr('1;38;5;214'),
  gutter: color('38;5;240'),
} as const

const PROVIDER_STYLE: Record<Provider, string> = {
  human: color('1;38;5;222'),
  claude: color('1;38;5;209'),
  codex: color('1;38;5;114'),
  gemini: color('1;38;5;75'),
  other: color('1;38;5;250'),
}

export const providerStyle = (provider: Provider): string => PROVIDER_STYLE[provider] || S.bold
