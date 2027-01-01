import { expect, test } from "bun:test"
import { familySpec, ggufFamilies, representativeFamily, searchHuggingFace } from "../../src/util/huggingface"

const lfs = (path: string, size: number) => ({
  path,
  type: "file" as const,
  size,
  lfs: { oid: "a".repeat(64), size },
})

test("ggufFamilies: split parts group into one family, ordered, sized", () => {
  const families = ggufFamilies([
    lfs("UD-Q4_K_M/Model-00002-of-00002.gguf", 200),
    lfs("UD-Q4_K_M/Model-00001-of-00002.gguf", 100),
  ])
  expect(families).toHaveLength(1)
  expect(families[0]!.stem).toBe("Model")
  expect(families[0]!.parts.map((part) => part.stem)).toEqual(["Model-00001-of-00002", "Model-00002-of-00002"])
  expect(families[0]!.totalBytes).toBe(300)
})

test("ggufFamilies: incomplete split families are dropped (they cannot load)", () => {
  expect(ggufFamilies([lfs("Model-00002-of-00002.gguf", 200)])).toHaveLength(0)
  expect(
    ggufFamilies([lfs("Model-00001-of-00003.gguf", 100), lfs("Model-00003-of-00003.gguf", 300)]),
  ).toHaveLength(0)
})

test("ggufFamilies: projectors, non-GGUF and non-LFS entries are skipped", () => {
  const families = ggufFamilies([
    lfs("mmproj-model-f16.gguf", 50),
    { path: "README.md", type: "file", size: 10 },
    { path: "Model-Q4.gguf", type: "file", size: 100 },
    lfs("Model-Q4_K_M.gguf", 100),
  ])
  expect(families.map((family) => family.stem)).toEqual(["Model-Q4_K_M"])
})

test("representativeFamily: Q4_K_M first, then any Q4, else smallest", () => {
  const families = ggufFamilies([
    lfs("Model-Q8_0.gguf", 900),
    lfs("Model-Q4_K_M.gguf", 500),
    lfs("Model-BF16.gguf", 100),
  ])
  expect(representativeFamily(families)?.stem).toBe("Model-Q4_K_M")
  const noQ4 = ggufFamilies([lfs("Model-Q8_0.gguf", 900), lfs("Model-BF16.gguf", 100)])
  expect(representativeFamily(noQ4)?.stem).toBe("Model-BF16")
  expect(representativeFamily([])).toBeUndefined()
})

test("familySpec: builds the download spec with repo paths and pinned sha256", () => {
  const [family] = ggufFamilies([
    lfs("UD-Q4_K_M/Model-00001-of-00002.gguf", 100),
    lfs("UD-Q4_K_M/Model-00002-of-00002.gguf", 200),
  ])
  const spec = familySpec("author/repo", family!)
  expect(spec.id).toBe("Model-00001-of-00002")
  expect(spec.totalBytes).toBe(300)
  expect(spec.parts[0]!.url).toBe(
    "https://huggingface.co/author/repo/resolve/main/UD-Q4_K_M/Model-00001-of-00002.gguf",
  )
  expect(spec.parts[0]!.sha256).toBe("a".repeat(64))
})

test("searchHuggingFace: an empty query never hits the network", async () => {
  expect(await searchHuggingFace("   ")).toEqual([])
})