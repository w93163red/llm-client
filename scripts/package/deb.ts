import type { Arch } from './node-runtime.ts'

export const APP_ID = 'app.mishu.shell'
export const INSTALL_DIR = '/opt/mishu'

export type DebArch = 'amd64' | 'arm64'

export function debArch(arch: Arch): DebArch {
  return arch === 'x64' ? 'amd64' : 'arm64'
}

export function debFileName(version: string, arch: Arch): string {
  return `mishu_${version}_${debArch(arch)}.deb`
}

export const ICON_SIZES: readonly number[] = [48, 128, 256, 512]

export function iconPath(size: number): string {
  return `usr/share/icons/hicolor/${String(size)}x${String(size)}/apps/${APP_ID}.png`
}

export function desktopEntry(): string {
  return `[Desktop Entry]
Type=Application
Name=Mishu
Comment=Drive coding agents from one window
Exec=/usr/bin/mishu
Icon=${APP_ID}
Terminal=false
Categories=Development;
StartupWMClass=${APP_ID}
`
}

export function controlFields(version: string, arch: Arch): string {
  return `Package: mishu
Version: ${version}
Architecture: ${debArch(arch)}
Section: devel
Priority: optional
Maintainer: Mishu <noreply@mishu.invalid>
Recommends: git, python3 (>= 3.11)
Suggests: latexmk
Description: Desktop client for coding agents
 Mishu drives Claude Code, Codex and other coding agents over the
 Agent Client Protocol from one window. The package carries its own
 Node.js runtime and needs no other tool.
`
}

export const SYSTEMD_DIR = 'usr/lib/systemd/system'
export const SERVICE_FILE = 'mishu-server@.service'

export const SANDBOX: readonly string[] = [
  'NoNewPrivileges=yes',
  'ProtectSystem=full',
  'PrivateTmp=yes',
  'ProtectKernelTunables=yes',
  'ProtectKernelModules=yes',
  'ProtectKernelLogs=yes',
  'ProtectControlGroups=yes',
  'ProtectProc=invisible',
  'ProtectHostname=yes',
  'RestrictSUIDSGID=yes',
  'RestrictRealtime=yes',
  'LockPersonality=yes',
  'SystemCallArchitectures=native',
  'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK',
]

export function systemdUnit(): string {
  return `[Unit]
Description=Mishu headless server for %i
After=network-online.target
Wants=network-online.target

[Service]
Type=exec
User=%i
ExecStart=/usr/bin/mishu-server
Environment=MISHU_DATA_DIR=/var/lib/mishu-server/%i
Environment=MISHU_WEB_DIR=${INSTALL_DIR}/resources/web
Environment=MISHU_LOGIN_ENV=1
Environment=MISHU_REQUIRE_PASSWORD=1
EnvironmentFile=/etc/mishu/%i.env
StateDirectory=mishu-server/%i
StateDirectoryMode=0700
Restart=on-failure
RestartPreventExitStatus=2 3
RestartSec=3
TimeoutStopSec=30
${SANDBOX.join('\n')}

[Install]
WantedBy=multi-user.target
`
}

export function serverEnvExample(): string {
  return `# Settings for mishu-server@<user>. Copy this file to /etc/mishu/<user>.env, set the mode to 0600
# and owner root (systemd reads it as root), then: systemctl enable --now mishu-server@<user>
# Make the hash with:  mishu-server hash-password
MISHU_HOST=127.0.0.1
MISHU_PORT=4317
MISHU_HASHED_PASSWORD=
# Listening beyond this machine sends the password and the session cookie in clear text unless TLS ends
# in front of Mishu. Prefer a reverse proxy on this machine (docs: headless.md) over:
#MISHU_HOST=0.0.0.0
# The address people type, and the address of the reverse proxy in front (docs: headless.md)
#MISHU_PUBLIC_URL=https://mishu.example.com
#MISHU_TRUSTED_PROXIES=127.0.0.1
#MISHU_TERMINALS=0
`
}
