/** URLs worth citing from one assistant message, in first-seen order. */
type SourcePart = {
  readonly type: string
  readonly text?: string
  readonly state?: {
    readonly status?: string
    readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
  }
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/g
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>]+$/

export function extractSources(content: readonly SourcePart[]): string[] {
  const found = content.flatMap((part) => {
    if (part.type === "text") return part.text ? [part.text] : []
    if (part.type !== "tool" || part.state?.status !== "completed") return []
    return (part.state.content ?? []).flatMap((item) => (item.type === "text" && item.text ? [item.text] : []))
  })
  const seen = new Set<string>()
  for (const text of found) {
    for (const match of text.match(URL_PATTERN) ?? []) {
      const url = match.replace(TRAILING_PUNCTUATION, "")
      if (url.length > "https://".length) seen.add(url)
    }
  }
  return [...seen]
}
