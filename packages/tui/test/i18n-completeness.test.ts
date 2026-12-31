import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { STRINGS } from "../src/i18n"

/**
 * German-coverage guard: every catalog entry carries both languages, and
 * every literal t() key referenced from src exists in the catalog (a typo
 * would render the raw key in the UI).
 */
describe("i18n completeness", () => {
  test("every catalog key has en and ger", () => {
    for (const [key, pair] of Object.entries(STRINGS)) {
      expect(pair.en, `${key}.en`).toBeTruthy()
      expect(pair.ger, `${key}.ger`).toBeTruthy()
    }
  })

  test("every literal t() key in src exists in the catalog", () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry)
        const st = statSync(full)
        if (st.isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry)) files.push(full)
      }
    }
    walk(path.join(import.meta.dir, "..", "src"))
    const used = new Set<string>()
    for (const file of files) {
      const src = readFileSync(file, "utf8")
      for (const match of src.matchAll(/(?<![.\w])t\(\s*[^,]+,\s*"([a-zA-Z0-9._]+)"/g)) used.add(match[1])
    }
    expect(used.size).toBeGreaterThan(0)
    for (const key of used) expect(STRINGS[key], `missing catalog key: ${key}`).toBeTruthy()
  })
})