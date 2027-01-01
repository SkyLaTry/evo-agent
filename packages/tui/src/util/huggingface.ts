import type { LocalModelSpec } from "./local-models"

/**
 * Hugging Face search for the model picker: find any free GGUF model, show
 * its creator, exact size and a live runnability verdict, and download it
 * into the Yodia Smart Router store.
 *
 * Safety contract: only complete, LFS-backed `.gguf` families are ever
 * offered — split families carry every part (the engine loads a family from
 * its first part, and YSR registers it by the first part's stem), every file
 * carries the sha256 the download verifies against, and nothing but these
 * specs reaches the downloader.
 */

const HF = "https://huggingface.co"
const SEARCH_LIMIT = 15
const REQUEST_TIMEOUT_MS = 15_000

export interface HfGgufFile {
  /** Repo-relative path (may nest under a quant directory). */
  readonly path: string
  /** Basename without `.gguf` — the file stem YSR registers by. */
  readonly stem: string
  readonly bytes: number
  /** The HF LFS object id; the download verifies the file against it. */
  readonly sha256: string
}

/** The download unit: one file, or every part of a split family. */
export interface HfModelFamily {
  /** Family stem (split part suffix removed). */
  readonly stem: string
  readonly parts: readonly HfGgufFile[]
  readonly totalBytes: number
}

export interface HfSearchResult {
  readonly id: string
  readonly author: string
  readonly name: string
  readonly downloads: number
  readonly families: readonly HfModelFamily[]
  /** The balanced default the list row sizes by (Q4_K_M first, else smallest). */
  readonly representative: HfModelFamily | undefined
  /** False when the file listing could not be fetched (the row stays selectable). */
  readonly treeLoaded: boolean
}

interface HfTreeEntry {
  readonly path?: string
  readonly type?: string
  readonly size?: number
  readonly lfs?: { readonly oid?: string; readonly size?: number }
}

interface HfSearchEntry {
  readonly id?: string
  readonly downloads?: number
}

const SPLIT_PART_RE = /-(\d{5})-of-(\d{5})$/i

/**
 * Group a repo tree into downloadable families: `.gguf` files only (no
 * projectors), LFS-backed only (size + sha256 present), and split families
 * only when every part is there — an incomplete family cannot be loaded.
 */
export function ggufFamilies(tree: readonly HfTreeEntry[]): HfModelFamily[] {
  interface Bucket {
    total: number
    parts: Map<number, HfGgufFile>
  }
  const buckets = new Map<string, Bucket>()
  for (const entry of tree) {
    const path = entry.path ?? ""
    if (!path.toLowerCase().endsWith(".gguf")) continue
    if (entry.type !== undefined && entry.type !== "file") continue
    const name = path.slice(path.lastIndexOf("/") + 1)
    if (/^mmproj[-.]/i.test(name)) continue
    const sha256 = entry.lfs?.oid
    const bytes = entry.lfs?.size ?? entry.size
    if (!sha256 || !bytes) continue
    const stem = name.slice(0, -".gguf".length)
    const match = SPLIT_PART_RE.exec(stem)
    const key = match ? stem.slice(0, match.index) : stem
    const bucket = buckets.get(key) ?? { total: match ? Number(match[2]) : 1, parts: new Map<number, HfGgufFile>() }
    bucket.parts.set(match ? Number(match[1]) : 1, { path, stem, bytes, sha256 })
    buckets.set(key, bucket)
  }
  return [...buckets.entries()].flatMap(([stem, bucket]) => {
    if (bucket.parts.size !== bucket.total) return []
    for (let index = 1; index <= bucket.total; index++) if (!bucket.parts.has(index)) return []
    const parts = [...bucket.parts.entries()].toSorted((a, b) => a[0] - b[0]).map(([, part]) => part)
    return [{ stem, parts, totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0) }]
  })
}

/** The balanced default for a repo row: Q4_K_M first, then any Q4, else smallest. */
export function representativeFamily(families: readonly HfModelFamily[]): HfModelFamily | undefined {
  if (families.length === 0) return undefined
  const rank = (family: HfModelFamily) => {
    const stem = family.stem.toLowerCase()
    if (stem.includes("q4_k_m")) return 0
    if (stem.includes("q4")) return 1
    return 2
  }
  return [...families].toSorted((a, b) => rank(a) - rank(b) || a.totalBytes - b.totalBytes)[0]
}

/** A family as a download spec; the downloader re-derives safe stems from the URLs. */
export function familySpec(repoId: string, family: HfModelFamily): LocalModelSpec {
  return {
    id: family.parts[0]!.stem,
    name: family.stem,
    parts: family.parts.map((part) => ({
      url: `${HF}/${repoId}/resolve/main/${part.path}`,
      bytes: part.bytes,
      sha256: part.sha256,
    })),
    totalBytes: family.totalBytes,
  }
}

async function fetchJson(url: string, signal: AbortSignal | undefined): Promise<unknown> {
  const response = await fetch(url, {
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
      : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: "application/json" },
  })
  if (!response.ok) throw new Error(`Hugging Face request failed: HTTP ${response.status}`)
  return response.json()
}

function splitId(id: string) {
  return { author: id.split("/")[0] ?? id, name: id.split("/").slice(1).join("/") || id }
}

async function loadRepo(id: string, downloads: number, signal: AbortSignal | undefined): Promise<HfSearchResult> {
  const tree = (await fetchJson(`${HF}/api/models/${id}/tree/main?recursive=true`, signal)) as HfTreeEntry[]
  const families = ggufFamilies(Array.isArray(tree) ? tree : [])
  return { id, ...splitId(id), downloads, families, representative: representativeFamily(families), treeLoaded: true }
}

/**
 * Search Hugging Face for GGUF model repos (most downloads first) and enrich
 * each hit with its downloadable families. A repo whose file listing fails
 * still lists (treeLoaded false, no sizes) — one bad repo cannot sink the
 * search.
 */
export async function searchHuggingFace(query: string, signal?: AbortSignal): Promise<HfSearchResult[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const url = `${HF}/api/models?search=${encodeURIComponent(trimmed)}&filter=gguf&sort=downloads&direction=-1&limit=${SEARCH_LIMIT}`
  const entries = (await fetchJson(url, signal)) as HfSearchEntry[]
  const hits = (Array.isArray(entries) ? entries : []).filter((entry): entry is HfSearchEntry & { id: string } =>
    typeof entry.id === "string",
  )
  const settled = await Promise.allSettled(hits.map((entry) => loadRepo(entry.id, entry.downloads ?? 0, signal)))
  return settled.flatMap((result, index) => {
    const entry = hits[index]!
    if (result.status === "fulfilled") return [result.value]
    return [{ id: entry.id, ...splitId(entry.id), downloads: entry.downloads ?? 0, families: [], representative: undefined, treeLoaded: false }]
  })
}