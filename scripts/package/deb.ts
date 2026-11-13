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

// The file name is the application id the shell gives GTK, which is how a desktop environment matches a running window to this entry.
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

// Everything but Depends and Installed-Size, which the build container computes from the binaries it links.
export function controlFields(version: string, arch: Arch): string {
  return `Package: mishu
Version: ${version}
Architecture: ${debArch(arch)}
Section: devel
Priority: optional
Maintainer: Mishu <noreply@mishu.invalid>
Recommends: git
Description: Desktop client for coding agents
 Mishu drives Claude Code, Codex and other coding agents over the
 Agent Client Protocol from one window. The package carries its own
 Node.js runtime and needs no other tool.
`
}
