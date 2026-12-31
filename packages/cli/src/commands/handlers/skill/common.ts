import { execFile } from "node:child_process"
import { cp, mkdir, readFile, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

export function skillRoot(input: { config: string; cwd: string; project: boolean }) {
  return input.project ? path.join(input.cwd, ".opencode", "skills") : path.join(input.config, "skills")
}

/** A directory name that cannot escape the skills root. */
export function skillName(value: string) {
  const name = value
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  if (!name) throw new Error("A skill needs a name")
  return name
}

/** The `name` and `description` from a SKILL.md frontmatter block. */
export function manifest(content: string) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? ""
  const field = (key: string) => {
    const value = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front)?.[1]?.trim()
    if (!value) return undefined
    return value.replace(/^["']|["']$/g, "")
  }
  return { name: field("name"), description: field("description") }
}

export type Installed = {
  directory: string
  name: string
  description?: string
  path: string
}

export async function listSkills(root: string): Promise<Installed[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const skills: Installed[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const directory = path.join(root, entry.name)
    const file = path.join(directory, "SKILL.md")
    const content = await readFile(file, "utf8").catch(() => undefined)
    if (!content) continue
    const parsed = manifest(content)
    skills.push({
      directory,
      name: parsed.name ?? entry.name,
      ...(parsed.description === undefined ? {} : { description: parsed.description }),
      path: file,
    })
  }
  return skills.toSorted((a, b) => a.name.localeCompare(b.name))
}

const isGit = (source: string) => /^(https?:\/\/|git@)/.test(source) || source.endsWith(".git")

/** Copies or clones `source` into `root` and checks the result is a skill. */
export async function installSkill(input: { source: string; root: string; name?: string }) {
  const target = path.join(input.root, skillName(input.name ?? path.basename(input.source).replace(/\.git$/, "")))
  await mkdir(input.root, { recursive: true })
  await rm(target, { recursive: true, force: true })
  if (isGit(input.source)) {
    await run("git", ["clone", "--depth", "1", input.source, target])
  } else {
    const info = await stat(input.source)
    const directory = info.isDirectory() ? input.source : path.dirname(input.source)
    await cp(directory, target, { recursive: true })
  }
  const file = path.join(target, "SKILL.md")
  const content = await readFile(file, "utf8").catch(() => undefined)
  if (!content) {
    await rm(target, { recursive: true, force: true })
    throw new Error(`No SKILL.md found in ${input.source}`)
  }
  const parsed = manifest(content)
  return { target, skill: { name: parsed.name ?? path.basename(target), description: parsed.description } }
}

export async function removeSkill(root: string, name: string) {
  const target = path.join(root, skillName(name))
  const exists = await stat(target).then(
    () => true,
    () => false,
  )
  if (!exists) throw new Error(`No skill named ${name} in ${root}`)
  await rm(target, { recursive: true, force: true })
  return target
}
