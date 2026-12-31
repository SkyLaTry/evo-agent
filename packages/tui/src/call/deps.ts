import { writeFileSync } from "node:fs"

/**
 * Call dependency resolution: detect which package manager owns this system and
 * produce the exact install command for each missing piece (ffmpeg, whisper.cpp).
 *
 * EVO never runs privileged commands itself: system-package installs (sudo
 * pacman/apt/dnf/zypper/apk/xbps, macports, admin choco) hand off to the user's
 * terminal with the correct command pre-filled; user-level installs (brew, scoop,
 * user-scope winget) and source builds run in-process with progress.
 */

export type CallDep = "ffmpeg" | "whisper"

export type PackageManager = {
  id: string
  label: string
  /** True when the install command needs elevation — handed to a terminal, never run by EVO. */
  privileged: boolean
  /** AUR helper (yay/paru) when pacman is the package manager; whisper.cpp is AUR-only there. */
  aurHelper?: string
}

export type InstallPlan = {
  command: string
  privileged: boolean
  note?: string
}

export type Toolchain = { git: boolean; cmake: boolean; cc: boolean }

const LINUX_PM_IDS = ["pacman", "apt", "dnf", "zypper", "apk", "xbps-install"] as const

export function parseOsRelease(text: string) {
  const get = (key: string) => new RegExp(`^${key}=\\s*(.*)$`, "m").exec(text)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? ""
  const id = get("ID").toLowerCase()
  const idLike = get("ID_LIKE")
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
  return { id, idLike }
}

/** Arch-family check: the distro id or any ID_LIKE token names an Arch derivative. */
function isArchFamily(id: string, idLike: readonly string[]) {
  return [id, ...idLike].some((value) => ["arch", "manjaro", "garuda", "cachyos", "endeavouros", "archlinux"].includes(value))
}

export function detectLinuxPackageManager(osRelease: string, has: (name: string) => boolean): PackageManager {
  const { id, idLike } = parseOsRelease(osRelease)
  if (isArchFamily(id, idLike) || has("pacman")) {
    const aurHelper = has("yay") ? "yay" : has("paru") ? "paru" : undefined
    return { id: "pacman", label: "pacman", privileged: true, aurHelper }
  }
  if (idLike.includes("debian") || idLike.includes("ubuntu") || id === "debian" || id === "ubuntu" || has("apt"))
    return { id: "apt", label: "apt", privileged: true }
  if (idLike.some((value) => ["fedora", "rhel", "centos"].includes(value)) || has("dnf"))
    return { id: "dnf", label: "dnf", privileged: true }
  if (idLike.some((value) => value.includes("suse")) || has("zypper")) return { id: "zypper", label: "zypper", privileged: true }
  if (id === "alpine" || has("apk")) return { id: "apk", label: "apk", privileged: true }
  if (id === "void" || has("xbps-install")) return { id: "xbps", label: "xbps", privileged: true }
  for (const pm of LINUX_PM_IDS) if (has(pm)) return { id: pm, label: pm, privileged: true }
  return { id: "source", label: "source build", privileged: false }
}

export function detectPackageManager(platform: NodeJS.Platform, osRelease: string, has: (name: string) => boolean): PackageManager {
  if (platform === "darwin") {
    if (has("brew")) return { id: "brew", label: "Homebrew", privileged: false }
    if (has("port")) return { id: "port", label: "MacPorts", privileged: true }
    return { id: "source", label: "source build", privileged: false }
  }
  if (platform === "win32") {
    if (has("scoop")) return { id: "scoop", label: "scoop", privileged: false }
    if (has("winget")) return { id: "winget", label: "winget", privileged: false }
    if (has("choco")) return { id: "choco", label: "Chocolatey", privileged: true }
    return { id: "source", label: "source build", privileged: false }
  }
  return detectLinuxPackageManager(osRelease, has)
}

/**
 * The install command for one dependency on one system, or undefined when no
 * packaged route exists (the caller then offers the source build).
 */
export function installPlan(pm: PackageManager, dep: CallDep): InstallPlan | undefined {
  switch (pm.id) {
    case "pacman":
      return dep === "ffmpeg"
        ? { command: "sudo pacman -S --needed ffmpeg", privileged: true }
        : pm.aurHelper
          ? {
              command: `${pm.aurHelper} -S --needed whisper-cpp`,
              privileged: true,
              note: "AUR build — needs base-devel (cmake, git, a compiler).",
            }
          : undefined
    case "apt":
      return dep === "ffmpeg"
        ? { command: "sudo apt-get update && sudo apt-get install -y ffmpeg", privileged: true }
        : {
            command: "sudo apt-get install -y whisper.cpp",
            privileged: true,
            note: "Not in every Ubuntu release — the source build works everywhere.",
          }
    case "dnf":
      return dep === "ffmpeg"
        ? { command: "sudo dnf install -y ffmpeg", privileged: true, note: "Fedora keeps ffmpeg in RPM Fusion." }
        : undefined
    case "zypper":
      return dep === "ffmpeg" ? { command: "sudo zypper install -y ffmpeg", privileged: true, note: "Needs the Packman repo." } : undefined
    case "apk":
      return dep === "ffmpeg" ? { command: "sudo apk add ffmpeg", privileged: true } : undefined
    case "xbps":
      return dep === "ffmpeg" ? { command: "sudo xbps-install -Sy ffmpeg", privileged: true } : undefined
    case "brew":
      return dep === "ffmpeg"
        ? { command: "brew install ffmpeg", privileged: false }
        : { command: "brew install whisper-cpp", privileged: false }
    case "port":
      return dep === "ffmpeg" ? { command: "sudo port install ffmpeg", privileged: true } : undefined
    case "winget":
      return dep === "ffmpeg"
        ? {
            command: "winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements",
            privileged: false,
          }
        : undefined
    case "scoop":
      return dep === "ffmpeg"
        ? { command: "scoop install ffmpeg", privileged: false }
        : { command: "scoop install whisper-cpp", privileged: false, note: "If the bucket lacks it, build from source." }
    case "choco":
      return dep === "ffmpeg" ? { command: "choco install ffmpeg -y", privileged: true } : undefined
    default:
      return undefined
  }
}

export function toolchainAvailable(has: (name: string) => boolean): Toolchain {
  return {
    git: has("git"),
    cmake: has("cmake"),
    cc: has("cc") || has("gcc") || has("clang"),
  }
}

/** Build whisper.cpp from source into ~/.local/bin — the universal, unprivileged route. */
export function sourceBuildPlan(toolchain: Toolchain): InstallPlan | undefined {
  if (!toolchain.git || !toolchain.cmake || !toolchain.cc) return undefined
  return {
    command:
      'set -e; d=$(mktemp -d); git clone --depth 1 https://github.com/ggerganov/whisper.cpp "$d/w" && ' +
      'cmake -S "$d/w" -B "$d/w/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF && ' +
      'cmake --build "$d/w/build" -j && install -Dm755 "$d/w/build/bin/whisper-cli" "$HOME/.local/bin/whisper-cli" && rm -rf "$d"',
    privileged: false,
    note: "Builds whisper.cpp from source into ~/.local/bin (a few minutes).",
  }
}

const TERMINAL_ARGV: Record<string, (script: string) => string[]> = {
  konsole: (script) => ["konsole", "-e", "bash", script],
  "gnome-terminal": (script) => ["gnome-terminal", "--", "bash", script],
  "xfce4-terminal": (script) => ["xfce4-terminal", "-e", `bash ${script}`],
  alacritty: (script) => ["alacritty", "-e", "bash", script],
  kitty: (script) => ["kitty", "bash", script],
  wezterm: (script) => ["wezterm", "start", "--", "bash", script],
  xterm: (script) => ["xterm", "-e", `bash ${script}`],
  st: (script) => ["st", "-e", "bash", script],
}

/**
 * Hand a privileged command to the user's terminal so the elevation prompt lands
 * in a real terminal, never inside the TUI. Returns false when no terminal can
 * be found (the caller then copies the command instead).
 */
export function openTerminalWith(command: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "darwin") {
    const escaped = command.replace(/["\\]/g, "\\$&")
    const proc = Bun.spawn(["osascript", "-e", `tell application "Terminal" to do script "${escaped}"`], {
      stdout: "ignore",
      stderr: "ignore",
    })
    void proc.exited
    return true
  }
  if (platform === "win32") {
    const proc = Bun.spawn(["cmd", "/c", "start", "", "cmd", "/k", command], { stdout: "ignore", stderr: "ignore" })
    void proc.exited
    return true
  }
  const preferred = process.env.TERMINAL?.trim().split(/\s+/)[0]
  for (const name of [preferred, ...Object.keys(TERMINAL_ARGV)].filter(Boolean) as string[]) {
    const argv = TERMINAL_ARGV[name]
    if (!argv || !Bun.which(name)) continue
    const script = writeInstallScript(command)
    if (!script) continue
    const proc = Bun.spawn(argv(script), { stdout: "ignore", stderr: "ignore", stdin: "ignore" })
    void proc.exited
    return true
  }
  return false
}

function writeInstallScript(command: string): string | undefined {
  try {
    const file = `${process.env.TMPDIR ?? "/tmp"}/evo-install-${process.pid}-${Date.now()}.sh`
    writeFileSync(file, `#!/usr/bin/env bash\n${command}\n`, { mode: 0o700 })
    return file
  } catch {
    return undefined
  }
}

/** Run an unprivileged install command in-process, reporting the last error line on failure. */
export async function runInstallCommand(command: string, onLine: (line: string) => void): Promise<boolean> {
  const proc = Bun.spawn(["bash", "-lc", command], { stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (code !== 0) {
    onLine(stderr.trim().split("\n").filter(Boolean).slice(-1)[0] ?? `exit ${code}`)
    return false
  }
  void stdout
  return true
}