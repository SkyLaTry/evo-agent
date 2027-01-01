import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
  LOCAL_AI_MODELS,
  detectLocalModels,
  formatGb,
  hardwareVerdict,
  ysrModelsDir,
} from "../../src/util/local-models"

const GB = 1024 ** 3

test("verdict: model fits free VRAM → will run", () => {
  expect(hardwareVerdict(5 * GB, { vramFreeBytes: 20 * GB, ramAvailableBytes: 8 * GB, diskFreeBytes: 100 * GB })).toBe("will")
})

test("verdict: fits RAM with headroom → will likely run (CPU)", () => {
  expect(hardwareVerdict(5 * GB, { vramFreeBytes: undefined, ramAvailableBytes: 16 * GB, diskFreeBytes: 100 * GB })).toBe("likely")
})

test("verdict: only barely fits RAM → will slowly run (paged)", () => {
  // 16 GB weights + 1 GiB KV headroom exceed 16 GB RAM, but the weights alone fit.
  expect(hardwareVerdict(16 * GB, { vramFreeBytes: undefined, ramAvailableBytes: 16 * GB, diskFreeBytes: 100 * GB })).toBe("slow")
})

test("verdict: does not fit → won't run", () => {
  expect(hardwareVerdict(40 * GB, { vramFreeBytes: 8 * GB, ramAvailableBytes: 16 * GB, diskFreeBytes: 100 * GB })).toBe("no")
})

test("verdict: disk too small → won't run even with memory", () => {
  expect(hardwareVerdict(20 * GB, { vramFreeBytes: 80 * GB, ramAvailableBytes: 80 * GB, diskFreeBytes: 10 * GB })).toBe("no")
})

test("verdict: unknown hardware → will likely run (never gates on probes failing)", () => {
  expect(hardwareVerdict(5 * GB, { vramFreeBytes: undefined, ramAvailableBytes: undefined, diskFreeBytes: undefined })).toBe("likely")
})

test("formatGb: decimal GB labels", () => {
  expect(formatGb(5_946_648_928)).toBe("5.9 GB")
  expect(formatGb(0)).toBe("0.0 GB")
})

test("curated specs: totals match their parts", () => {
  for (const spec of LOCAL_AI_MODELS) {
    expect(spec.totalBytes).toBe(spec.parts.reduce((sum, part) => sum + part.bytes, 0))
    expect(spec.parts.length).toBeGreaterThanOrEqual(1)
  }
  // The ladder is ordered smallest first.
  const sizes = LOCAL_AI_MODELS.map((spec) => spec.totalBytes)
  expect(sizes).toEqual([...sizes].toSorted((a, b) => a - b))
})

// Detection runs against an isolated YSR_HOME (temp dir, set in beforeAll).
let dir = ""
let savedHome = ""

beforeAll(() => {
  dir = join(tmpdir(), `ysr-test-${process.pid}`)
  mkdirSync(join(dir, "models"), { recursive: true })
  writeFileSync(join(dir, "models", "Small-Model.gguf"), "x".repeat(1024))
  writeFileSync(join(dir, "models", "Big-Model.gguf"), "x".repeat(4096))
  writeFileSync(join(dir, "models", "mmproj-F32.gguf"), "x".repeat(512)) // projector: skipped
  writeFileSync(join(dir, "models", "Half.gguf.partial"), "x".repeat(2048)) // in-flight: skipped
  savedHome = process.env.YSR_HOME ?? ""
  process.env.YSR_HOME = dir
})

afterAll(() => {
  if (savedHome) process.env.YSR_HOME = savedHome
  else delete process.env.YSR_HOME
  rmSync(dir, { recursive: true, force: true })
})

test("detectLocalModels: YSR store only, sorted smallest first, projectors/partials skipped", () => {
  expect(ysrModelsDir()).toBe(join(dir, "models"))
  const found = detectLocalModels({ includePeers: false })
  expect(found.map((entry) => entry.id)).toEqual(["Small-Model", "Big-Model"])
  expect(found[0]!.bytes).toBe(1024)
  expect(found[0]!.inYsrStore).toBe(true)
})