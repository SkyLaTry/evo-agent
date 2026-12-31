import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { downloadJepaModel } from "../../src/feature-plugins/sidebar/jepa-download"
import { jepaModelsDir, type JepaModelSpec } from "../../src/feature-plugins/sidebar/jepa-models"

const spec: JepaModelSpec = {
  id: "test-model",
  name: "Test Model",
  family: "Test",
  quant: "Q4_K_M",
  url: "https://example.invalid/test.gguf",
  bytes: 10,
  note: "Test fixture.",
}

test("JEPA download rejects a file whose size does not match the spec", async () => {
  const dataHome = mkdtempSync(path.join(tmpdir(), "evo-jepa-"))
  const previous = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = dataHome
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response("short", { status: 200 })) as unknown as typeof fetch
  try {
    await expect(downloadJepaModel(spec).promise).rejects.toThrow(/expected 10 bytes, got 5/)
    expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf"))).toBe(false)
    expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf.partial"))).toBe(false)
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = previous
    rmSync(dataHome, { recursive: true, force: true })
  }
})

test("JEPA download installs a file whose size matches the spec", async () => {
  const dataHome = mkdtempSync(path.join(tmpdir(), "evo-jepa-"))
  const previous = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = dataHome
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response("0123456789", { status: 200 })) as unknown as typeof fetch
  try {
    await downloadJepaModel(spec).promise
    expect(await Bun.file(path.join(jepaModelsDir(), "test-model.gguf")).text()).toBe("0123456789")
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = previous
    rmSync(dataHome, { recursive: true, force: true })
  }
})
