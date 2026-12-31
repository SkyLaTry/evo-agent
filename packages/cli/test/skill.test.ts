import { expect, test } from "bun:test"
import { mkdtemp, mkdir, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { installSkill, listSkills, manifest, removeSkill, skillName, skillRoot } from "../src/commands/handlers/skill/common"

const temp = () => mkdtemp(path.join(os.tmpdir(), "evo-skill-"))

test("installs, lists and removes a skill", async () => {
  const root = await temp()
  const source = path.join(root, "source", "my-skill")
  await mkdir(source, { recursive: true })
  await writeFile(path.join(source, "SKILL.md"), "---\nname: my-skill\ndescription: Does things\n---\nBody\n")
  const target = path.join(root, "skills")

  const installed = await installSkill({ source, root: target })
  expect(installed.target).toBe(path.join(target, "my-skill"))
  expect((await listSkills(target)).map((skill) => [skill.name, skill.description])).toEqual([["my-skill", "Does things"]])

  await removeSkill(target, "my-skill")
  expect(await listSkills(target)).toEqual([])
  expect(removeSkill(target, "my-skill")).rejects.toThrow("No skill named")
})

test("a skill name cannot leave the skills root", async () => {
  const root = await temp()
  const source = path.join(root, "source")
  await mkdir(source, { recursive: true })
  await writeFile(path.join(source, "SKILL.md"), "---\nname: safe\n---\nBody\n")

  const installed = await installSkill({ source, root: path.join(root, "skills"), name: "../evil" })
  expect(installed.target).toBe(path.join(root, "skills", "evil"))
  expect(() => skillName("..")).toThrow("needs a name")
})

test("reads the manifest frontmatter", () => {
  expect(manifest("---\nname: one\ndescription: \"quoted\"\n---\nbody")).toEqual({
    name: "one",
    description: "quoted",
  })
  expect(manifest("no frontmatter")).toEqual({ name: undefined, description: undefined })
})

test("the skills root is global unless the project is asked for", () => {
  expect(skillRoot({ config: "/home/me/.config/evo", cwd: "/work/project", project: false })).toBe(
    "/home/me/.config/evo/skills",
  )
  expect(skillRoot({ config: "/home/me/.config/evo", cwd: "/work/project", project: true })).toBe(
    "/work/project/.opencode/skills",
  )
})
