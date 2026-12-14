import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, platform, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { BIN_ENTRY, PACKAGE_ROOT, SERVER_ENTRY, SKILL_DIR } from '../server/paths.ts'

const REPO_ROOT = PACKAGE_ROOT
const CLI_PATH = BIN_ENTRY
const LEGACY_CLI_PATH = join(REPO_ROOT, 'cli', 'tavola.ts')
const SERVER_PATH = SERVER_ENTRY
const SKILL_SRC = SKILL_DIR
const DATA_DIR = process.env.TAVOLA_DATA ?? join(homedir(), '.tavola')
const BIN_LINK = join(homedir(), '.local', 'bin', 'tavola')
const LAUNCH_AGENT_LABEL = 'dev.tavola.daemon'
const PLIST_PATH = join(homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`)

const SKILL_TARGETS = [
  join(homedir(), '.claude', 'skills', 'tavola'),
  join(homedir(), '.codex', 'skills', 'tavola'),
  join(homedir(), '.gemini', 'skills', 'tavola'),
  join(homedir(), '.agents', 'skills', 'tavola'),
]

const ensureSymlink = (target: string, linkPath: string) => {
  mkdirSync(dirname(linkPath), { recursive: true })
  try {
    const stat = lstatSync(linkPath)
    if (stat.isSymbolicLink() && readlinkSync(linkPath) === target) return false
    unlinkSync(linkPath)
  } catch {
    // Link does not exist yet.
  }
  symlinkSync(target, linkPath)
  return true
}

const removeOwnedSymlink = (target: string, linkPath: string): boolean => {
  try {
    const stat = lstatSync(linkPath)
    if (stat.isSymbolicLink() && readlinkSync(linkPath) === target) {
      unlinkSync(linkPath)
      return true
    }
  } catch {
    // Not present.
  }
  return false
}

const uid = () => String(userInfo().uid)

const launchctl = (args: string[], ignoreError = false) => {
  try {
    execFileSync('launchctl', args, { stdio: 'pipe' })
    return true
  } catch (error) {
    if (ignoreError) return false
    throw error
  }
}

const buildPlist = (): string => {
  const nodeBin = process.env.TAVOLA_NODE ?? process.execPath
  const port = process.env.TAVOLA_PORT ?? '4788'
  const logPath = join(DATA_DIR, 'daemon.log')

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${nodeBin}</string>
    <string>${SERVER_PATH}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_ROOT}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>TAVOLA_PORT</key>
    <string>${port}</string>
    <key>TAVOLA_DATA</key>
    <string>${DATA_DIR}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${logPath}</string>
  <key>StandardErrorPath</key>
  <string>${logPath}</string>
</dict>
</plist>
`
}

const configureGitHooks = () => {
  if (!existsSync(join(REPO_ROOT, '.git'))) return
  try {
    chmodSync(join(REPO_ROOT, '.githooks', 'pre-commit'), 0o755)
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: REPO_ROOT, stdio: 'pipe' })
    process.stdout.write('Configured git hooks (.githooks/pre-commit).\n')
  } catch {
    // Non-fatal if git is unavailable.
  }
}

const installDaemonMac = () => {
  mkdirSync(DATA_DIR, { recursive: true })
  mkdirSync(dirname(PLIST_PATH), { recursive: true })
  writeFileSync(PLIST_PATH, buildPlist(), 'utf8')

  const domain = `gui/${uid()}`
  launchctl(['bootout', `${domain}/${LAUNCH_AGENT_LABEL}`], true)
  launchctl(['bootstrap', domain, PLIST_PATH])
  launchctl(['kickstart', '-k', `${domain}/${LAUNCH_AGENT_LABEL}`])
  process.stdout.write(`Installed and started macOS LaunchAgent (${PLIST_PATH}).\n`)
}

const restartDaemonMac = () => {
  if (platform() !== 'darwin') {
    process.stdout.write('daemon:restart is macOS launchd-only. Restart your `npm start` process manually.\n')
    return
  }
  if (!existsSync(PLIST_PATH)) {
    installDaemonMac()
    return
  }
  launchctl(['kickstart', '-k', `gui/${uid()}/${LAUNCH_AGENT_LABEL}`])
  process.stdout.write(`Restarted ${LAUNCH_AGENT_LABEL}.\n`)
}

const uninstall = () => {
  if (platform() === 'darwin' && existsSync(PLIST_PATH)) {
    launchctl(['bootout', `gui/${uid()}/${LAUNCH_AGENT_LABEL}`], true)
    unlinkSync(PLIST_PATH)
    process.stdout.write(`Removed macOS LaunchAgent (${PLIST_PATH}).\n`)
  }
  if (removeOwnedSymlink(CLI_PATH, BIN_LINK) || removeOwnedSymlink(LEGACY_CLI_PATH, BIN_LINK)) {
    process.stdout.write(`Removed ${BIN_LINK}.\n`)
  }
  for (const target of SKILL_TARGETS) {
    if (removeOwnedSymlink(SKILL_SRC, target)) {
      process.stdout.write(`Removed skill link ${target}.\n`)
    }
  }
  process.stdout.write(`Uninstall complete. Your database in ${DATA_DIR} was preserved.\n`)
}

const install = () => {
  if (REPO_ROOT.includes(`${join('.npm', '_npx')}`)) {
    process.stderr.write(
      'Detected ephemeral npx cache directory. To install persistent skills/daemon, install globally first:\n' +
        '  npm install -g tavola && tavola setup\n',
    )
    process.exit(1)
  }

  chmodSync(CLI_PATH, 0o755)
  ensureSymlink(CLI_PATH, BIN_LINK)
  process.stdout.write(`Linked CLI: ${BIN_LINK} -> ${CLI_PATH}\n`)

  const inPath = (process.env.PATH ?? '').split(':').includes(dirname(BIN_LINK))
  if (!inPath) {
    process.stdout.write(`Note: add ${dirname(BIN_LINK)} to your PATH to invoke \`tavola\` directly.\n`)
  }

  let linkedSkills = 0
  for (const target of SKILL_TARGETS) {
    const harnessDir = dirname(dirname(target))
    if (existsSync(harnessDir)) {
      ensureSymlink(SKILL_SRC, target)
      process.stdout.write(`Linked skill: ${target}\n`)
      linkedSkills += 1
    }
  }
  if (linkedSkills === 0) {
    process.stdout.write(`No harness skill folders found; install manually from ${SKILL_SRC}.\n`)
  }

  configureGitHooks()

  if (platform() === 'darwin') {
    installDaemonMac()
  } else {
    process.stdout.write('Non-macOS platform detected: start the daemon with `npm start` (or configure systemd).\n')
  }
}

const flag = process.argv[2]
if (flag === '--uninstall') {
  uninstall()
} else if (flag === '--restart') {
  restartDaemonMac()
} else {
  install()
}
