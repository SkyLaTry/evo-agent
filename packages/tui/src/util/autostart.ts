import { execFile } from "node:child_process"
import { access, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

const quote = (value: string) => (/\s/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value)

/** One systemd user unit that runs a command at login. */
export function unitContent(input: {
  description: string
  executable: string
  args: readonly string[]
  after?: readonly string[]
}) {
  return `[Unit]
Description=${input.description}
After=${["network-online.target", ...(input.after ?? [])].join(" ")}

[Service]
Type=simple
ExecStart=${[quote(input.executable), ...input.args].join(" ")}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`
}

/** The systemd user unit that starts the EVO background service at login. */
export function autostartUnit(executable: string) {
  return unitContent({
    description: "EVO background service",
    executable,
    args: ["serve", "--service"],
  })
}

export function unitFile(name: string, home = process.env.HOME ?? "") {
  return path.join(home, ".config", "systemd", "user", `${name}.service`)
}

export function autostartFile(home = process.env.HOME ?? "") {
  return unitFile("evo", home)
}

async function setUserUnit(input: {
  name: string
  enabled: boolean
  content?: string
  home?: string
  platform?: NodeJS.Platform
}) {
  if ((input.platform ?? process.platform) !== "linux")
    throw new Error("Autostart is only implemented on Linux with systemd")
  const file = unitFile(input.name, input.home)
  const unit = `${input.name}.service`
  const exists = await access(file).then(
    () => true,
    () => false,
  )
  if (!input.enabled && !exists) return
  if (input.enabled) {
    if (!input.content) throw new Error(`Missing unit content for ${unit}`)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, input.content)
    await run("systemctl", ["--user", "daemon-reload"])
    await run("systemctl", ["--user", "enable", "--now", unit])
    return
  }
  await run("systemctl", ["--user", "disable", "--now", unit]).catch(() => {})
  await rm(file, { force: true })
  await run("systemctl", ["--user", "daemon-reload"]).catch(() => {})
}

/**
 * Installs or removes the login unit for the background service. Linux only:
 * elsewhere the setting reports that autostart is unavailable rather than
 * writing a file nothing reads.
 */
export async function setAutostart(
  enabled: boolean,
  options: { home?: string; executable?: string; platform?: NodeJS.Platform } = {},
) {
  return setUserUnit({
    name: "evo",
    enabled,
    content: autostartUnit(options.executable ?? process.execPath),
    home: options.home,
    platform: options.platform,
  })
}
