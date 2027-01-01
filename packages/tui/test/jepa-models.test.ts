import { expect, test } from "bun:test"
import { JEP_MODELS, verdict, type HostMemory } from "../src/feature-plugins/sidebar/jepa-models"
import { buildServerArgs } from "../src/feature-plugins/sidebar/jepa-server"

const GiB = 1024 ** 3

test("the curated catalog holds five small policy models with exact sizes and pinned hashes", () => {
  expect(JEP_MODELS.length).toBe(5)
  for (const spec of JEP_MODELS) {
    expect(spec.bytes).toBeGreaterThan(100 * 1024 * 1024)
    expect(spec.bytes).toBeLessThan(4 * GiB)
    expect(spec.url.startsWith("https://huggingface.co/")).toBe(true)
    expect(spec.sha256).toMatch(/^[0-9a-f]{64}$/)
  }
})

test("verdict uses free VRAM first, then available RAM for CPU-only", () => {
  const spec = JEP_MODELS[0]
  const memory: HostMemory = { vramFreeBytes: 8 * GiB, ramAvailableBytes: 32 * GiB }
  expect(verdict(spec, memory).level).toBe("gpu")
  const tight: HostMemory = { vramFreeBytes: 256 * 1024 * 1024, ramAvailableBytes: 22 * GiB }
  expect(verdict(spec, tight).level).toBe("cpu")
  const unknown: HostMemory = { vramFreeBytes: undefined, ramAvailableBytes: undefined }
  expect(verdict(spec, unknown).level).toBe("tight")
})

test("buildServerArgs places on GPU only when free VRAM comfortably fits", () => {
  const args = buildServerArgs("/tmp/jepa.gguf", 8 * GiB, 18791)
  expect(args).toContain("-m")
  expect(args[args.indexOf("--n-gpu-layers") + 1]).toBe("99")
  expect(args).toContain("--ctx-size")
  const cpu = buildServerArgs("/tmp/jepa.gguf", 256 * 1024 * 1024, 18791)
  expect(cpu[cpu.indexOf("--n-gpu-layers") + 1]).toBe("0")
  const unknown = buildServerArgs("/tmp/jepa.gguf", undefined, 18791)
  expect(unknown[unknown.indexOf("--n-gpu-layers") + 1]).toBe("0")
})
