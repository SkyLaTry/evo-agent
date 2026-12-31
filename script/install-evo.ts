#!/usr/bin/env bun
/**
 * Build this checkout and install it as the `evo` command:
 *
 *   bun run script/install-evo.ts
 *
 * The binary is installed to `$PREFIX/lib/evo/bin/evo` and linked from
 * `$PREFIX/bin/evo` ($PREFIX defaults to ~/.local). EVO uses its own
 * `evo` XDG namespace (config, database, service registration, TUI state),
 * so it never disturbs an installed OpenCode. The build needs Bun 1.4.4+; a
 * private toolchain is reused or downloaded under
 * `$PREFIX/share/evo/toolchain`.
 */
import { $ } from "bun"
import { chmod, copyFile, mkdir, readdir, rename, rm, symlink, unlink } from "node:fs/promises"
import path from "node:path"

const ROOT = path.resolve(import.meta.dir, "..")
const HOME = process.env.HOME ?? process.env.USERPROFILE ?? ""
const PREFIX = process.env.EVO_PREFIX ?? path.join(HOME, ".local")
const INSTALL = path.join(PREFIX, "lib", "evo")
const BIN = path.join(PREFIX, "bin")
const CHANNEL = "evo"
const REQUIRED_BUN = "1.4.4"

function atLeast(version: string, required: string) {
  const have = version.split(".").map(Number)
  const want = required.split(".").map(Number)
  for (let index = 0; index < Math.max(have.length, want.length); index++) {
    const difference = (have[index] ?? 0) - (want[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

async function toolchain() {
  if (atLeast(process.versions.bun, REQUIRED_BUN)) return process.execPath
  const directory = path.join(PREFIX, "share", "evo", "toolchain")
  const cached = (await readdir(directory).catch(() => [] as string[]))
    .filter((name) => name.startsWith("bun-") && atLeast(name.slice(4), REQUIRED_BUN))
    .map((name) => ({ name, file: path.join(directory, name) }))
    .sort((a, b) => (atLeast(a.name.slice(4), b.name.slice(4)) ? -1 : 1))
  if (cached[0]) return cached[0].file

  const platform = process.platform === "win32" ? "windows" : process.platform
  const archive = `bun-${platform}-${process.arch}.zip`
  const release = `https://github.com/oven-sh/bun/releases/download/bun-v${REQUIRED_BUN}`
  const url = `${release}/${archive}`
  const sumsUrl = `${release}/SHASUMS256.txt`
  console.log(`downloading Bun ${REQUIRED_BUN} toolchain`)
  const [response, sumsResponse] = await Promise.all([fetch(url), fetch(sumsUrl)])
  if (!response.ok) throw new Error(`failed to download ${url}: ${response.status}`)
  if (!sumsResponse.ok) throw new Error(`failed to download ${sumsUrl}: ${sumsResponse.status}`)
  const expected = (await sumsResponse.text())
    .split("\n")
    .find((line) => line.trimEnd().endsWith(`  ${archive}`))
    ?.split(/\s+/)[0]
  if (!expected) throw new Error(`missing checksum for ${archive} in Bun release ${REQUIRED_BUN}`)
  const staging = path.join(directory, `.download-${process.pid}`)
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true })
  const zip = path.join(staging, archive)
  // Stream to disk instead of `Bun.write(zip, response)`: passing the Response
  // object hangs forever if it gets GC'd mid-download (oven-sh/bun#40278).
  // Verify integrity before extracting: the toolchain is executed, so a
  // tampered zip must not reach unzip.
  const hash = new Bun.CryptoHasher("sha256")
  const sink = Bun.file(zip).writer()
  for await (const chunk of response.body!) {
    hash.update(chunk)
    await sink.write(chunk)
  }
  await sink.end()
  if (hash.digest("hex") !== expected) {
    await rm(staging, { recursive: true, force: true })
    throw new Error(`checksum mismatch for ${archive} in Bun release ${REQUIRED_BUN}`)
  }
  await $`unzip -oq ${zip} -d ${staging}`.quiet()
  const extracted = path.join(staging, `bun-${platform}-${process.arch}`, platform === "windows" ? "bun.exe" : "bun")
  const target = path.join(directory, `bun-${REQUIRED_BUN}`)
  await rename(extracted, target)
  await chmod(target, 0o755)
  await rm(staging, { recursive: true, force: true })
  return target
}

const bun = await toolchain()
const outdir = path.join(ROOT, "packages", "cli", "dist")
// Report the upstream base version so provider version gates (free Zen models)
// keep working; the `evo` channel still separates EVO's data and services.
const version = (await Bun.file(path.join(ROOT, "packages", "cli", "package.json")).json()).version
console.log(`building EVO (${CHANNEL}) with Bun ${bun === process.execPath ? process.versions.bun : REQUIRED_BUN}`)
await $`${bun} run script/build.ts --single --skip-web-ui --skip-install --outdir=${outdir}`
  .cwd(path.join(ROOT, "packages", "cli"))
  .env({ ...process.env, OPENCODE_CHANNEL: CHANNEL, OPENCODE_VERSION: version })

const platform = process.platform === "win32" ? "windows" : process.platform
const executable = process.platform === "win32" ? "opencode.exe" : "opencode"
const built = path.join(outdir, `cli-${platform}-${process.arch}`, "bin", executable)
if (!(await Bun.file(built).exists())) throw new Error(`build output missing: ${built}`)

await mkdir(path.join(INSTALL, "bin"), { recursive: true })
await mkdir(BIN, { recursive: true })
// Stage then rename: replacing the binary while a service runs it must not
// write through the running executable (ETXTBSY on Linux).
const installed = path.join(INSTALL, "bin", "evo")
const staged = `${installed}.${process.pid}`
await copyFile(built, staged)
await chmod(staged, 0o755)
await rename(staged, installed)

const link = path.join(BIN, process.platform === "win32" ? "evo.exe" : "evo")
await unlink(link).catch(() => {})
if (process.platform === "win32") await copyFile(installed, link)
else await symlink(path.relative(BIN, installed), link)

const data = process.env.XDG_DATA_HOME ?? path.join(HOME, ".local", "share")
const config = process.env.XDG_CONFIG_HOME ?? path.join(HOME, ".config")
const completions = [
  { file: path.join(data, "bash-completion", "completions", "evo"), shell: "bash" },
  { file: path.join(data, "zsh", "site-functions", "_evo"), shell: "zsh" },
  { file: path.join(config, "fish", "completions", "evo.fish"), shell: "fish" },
]
for (const completion of completions) {
  await mkdir(path.dirname(completion.file), { recursive: true })
  await Bun.write(completion.file, await $`${link} --completions ${completion.shell}`.text())
}

console.log(`installed evo -> ${link}`)
console.log((await $`${link} --version`.text()).trim())
