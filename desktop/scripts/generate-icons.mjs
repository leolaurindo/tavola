import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const DESKTOP_DIR = resolve(import.meta.dirname, '..')
const ICONS_DIR = join(DESKTOP_DIR, 'src-tauri', 'icons')
mkdirSync(ICONS_DIR, { recursive: true })

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean)

const chromeBin = CHROME_CANDIDATES.find((p) => existsSync(p))
if (!chromeBin) {
  throw new Error('Google Chrome or Chromium is required to rasterize SVG icons. Set CHROME_PATH.')
}

// macOS Big Sur+ squircle proportion: 824x824 content centered in 1024x1024 canvas (~10% safe margin).
const appIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">
  <defs>
    <linearGradient id="bg" x1="100" y1="100" x2="924" y2="924" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1b1f2b" />
      <stop offset="100%" stop-color="#10131c" />
    </linearGradient>
    <filter id="shadow" x="60" y="70" width="904" height="904" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000000" flood-opacity="0.35" />
    </filter>
  </defs>
  <g filter="url(#shadow)">
    <rect x="100" y="100" width="824" height="824" rx="188" fill="url(#bg)" stroke="#2c3345" stroke-width="14" />
  </g>
  <g transform="translate(100, 100) scale(12.875)">
    <circle cx="32" cy="33" r="13.5" stroke="#7c9cff" stroke-width="3.75" />
    <circle cx="32" cy="33" r="4.5" fill="#eef0f4" />
    <circle cx="32" cy="13.5" r="5.8" fill="#e07a5f" stroke="#151821" stroke-width="2.5" />
    <circle cx="48.9" cy="42.8" r="5.8" fill="#34d399" stroke="#151821" stroke-width="2.5" />
    <circle cx="15.1" cy="42.8" r="5.8" fill="#60a5fa" stroke="#151821" stroke-width="2.5" />
  </g>
</svg>`

// Monochrome template icon (44x44 @2x -> 22pt macOS Menu Bar). Black pixels only; macOS tints automatically.
const trayIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 64 64" fill="none">
  <circle cx="32" cy="33" r="15" stroke="#000000" stroke-width="4.5" />
  <circle cx="32" cy="33" r="4.5" fill="#000000" />
  <circle cx="32" cy="10.5" r="6" fill="#000000" />
  <circle cx="51.5" cy="44.2" r="6" fill="#000000" />
  <circle cx="12.5" cy="44.2" r="6" fill="#000000" />
</svg>`

const rasterize = (svg, width, height, outPath) => {
  const tmp = mkdtempSync(join(tmpdir(), 'tavola-icon-'))
  try {
    const htmlPath = join(tmp, 'icon.html')
    writeFileSync(
      htmlPath,
      `<!doctype html><html><body style="margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:transparent">${svg}</body></html>`,
      'utf8',
    )
    execFileSync(
      chromeBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--default-background-color=00000000',
        '--force-device-scale-factor=1',
        `--window-size=${width},${height}`,
        `--screenshot=${outPath}`,
        `file://${htmlPath}`,
      ],
      { stdio: 'pipe' },
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const sourceAppPng = join(ICONS_DIR, 'source-app-icon.png')
const trayPng = join(ICONS_DIR, 'tray-template.png')

rasterize(appIconSvg, 1024, 1024, sourceAppPng)
rasterize(trayIconSvg, 44, 44, trayPng)
process.stdout.write(`Rendered ${sourceAppPng} and ${trayPng}\n`)

execFileSync('npx', ['tauri', 'icon', sourceAppPng, '--output', ICONS_DIR], {
  cwd: DESKTOP_DIR,
  stdio: 'inherit',
})
rmSync(sourceAppPng, { force: true })
// Keep desktop-only icons (macOS, Windows, Linux + tray template).
for (const entry of readdirSync(ICONS_DIR)) {
  if (entry === 'android' || entry === 'ios' || entry.startsWith('Square') || entry === 'StoreLogo.png') {
    rmSync(join(ICONS_DIR, entry), { recursive: true, force: true })
  }
}
process.stdout.write('Generated all Tauri desktop icons.\n')
