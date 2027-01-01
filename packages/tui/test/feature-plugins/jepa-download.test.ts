import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { downloadJepaModel } from "../../src/feature-plugins/sidebar/jepa-download"
import { jepaModelsDir, type JepaModelSpec } from "../../src/feature-plugins/sidebar/jepa-models"

const fixture: JepaModelSpec = {
  id: "test-model",
  name: "Test Model",
  family: "Test",
  quant: "Q4_K_M",
  url: "https://huggingface.co/test/repo/resolve/main/test.gguf",
  bytes: 10,
  sha256: "84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882", // sha256("0123456789")
  note: "Test fixture.",
}

/** Mock fetch response carrying the final URL real fetches report (the redirect check reads it). */
const hfResponse = (body: string) => {
  const response = new Response(body, { status: 200 })
  Object.defineProperty(response, "url", { value: "https://cdn-lfs-us-1.huggingface.co/test/repo/test.gguf" })
  return response
}

const withTempHome = async (run: () => Promise<void>) => {
  const dataHome = mkdtempSync(path.join(tmpdir(), "evo-jepa-"))
  const previous = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = dataHome
  try {
    await run()
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = previous
    rmSync(dataHome, { recursive: true, force: true })
  }
}

test("JEPA download rejects a file whose size does not match the spec", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => hfResponse("short")) as unknown as typeof fetch
  try {
    await withTempHome(async () => {
      await expect(downloadJepaModel(fixture).promise).rejects.toThrow(/expected 10 bytes, got 5/)
      expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf"))).toBe(false)
      expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf.partial"))).toBe(false)
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("JEPA download rejects a file whose sha256 does not match the spec", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => hfResponse("0123456789")) as unknown as typeof fetch
  try {
    await withTempHome(async () => {
      await expect(downloadJepaModel({ ...fixture, sha256: "f".repeat(64) }).promise).rejects.toThrow(/sha256 mismatch/)
      expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf"))).toBe(false)
      expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf.partial"))).toBe(false)
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("JEPA download rejects an untrusted source URL before fetching", async () => {
  const originalFetch = globalThis.fetch
  let fetched = false
  globalThis.fetch = (async () => {
    fetched = true
    return hfResponse("0123456789")
  }) as unknown as typeof fetch
  try {
    await withTempHome(async () => {
      await expect(downloadJepaModel({ ...fixture, url: "https://example.invalid/test.gguf" }).promise).rejects.toThrow(
        /trusted/,
      )
      expect(fetched).toBe(false)
      expect(existsSync(path.join(jepaModelsDir(), "test-model.gguf.partial"))).toBe(false)
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("JEPA download installs a file whose size and sha256 match the spec", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => hfResponse("0123456789")) as unknown as typeof fetch
  try {
    await withTempHome(async () => {
      await downloadJepaModel(fixture).promise
      expect(await Bun.file(path.join(jepaModelsDir(), "test-model.gguf")).text()).toBe("0123456789")
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})