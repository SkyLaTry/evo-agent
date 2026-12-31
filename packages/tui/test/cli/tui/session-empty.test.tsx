import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const created = Date.UTC(2026, 0, 2, 3, 4)

function session(title?: string) {
  return {
    id: "ses_empty",
    title,
    projectID: "proj_test",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "first" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created, updated: created },
  }
}

async function mount(options: { title?: string; messages?: unknown[]; connected?: boolean; box?: "rounded" | "normal" } = {}) {
  const info = session(options.title)
  const setup = await createAppFixture({
    width: 120,
    height: 34,
    config: { animations: false, tabs: { mode: "off" }, ...(options.box ? { prompt: { box: options.box } } : {}) },
    args: { sessionID: info.id },
    fetch: (url) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (options.connected && url.pathname === "/api/provider")
        return json({
          location,
          data: [{ id: "provider", name: "Provider", activation: "enabled", package: "openai-compatible" }],
        })
      if (url.pathname === "/api/session") return json({ data: [info], cursor: {} })
      if (url.pathname === `/api/session/${info.id}`) return json({ data: info })
      if (url.pathname === `/api/session/${info.id}/message`) return json({ data: options.messages ?? [], cursor: {} })
      if (url.pathname === `/api/session/${info.id}/inbox`) return json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })
  return setup
}

test("an empty session shows EVO branding in the chat", async () => {
  const setup = await mount()
  try {
    const frame = setup.captureCharFrame()
    expect(frame).toContain("EVO · ready when you are")
    expect(frame).toContain("▄█████")
  } finally {
    setup.renderer.destroy()
  }
})

test("the branding disappears once the session has a message", async () => {
  const setup = await mount({
    messages: [{ type: "user", id: "msg_1", text: "Hello", time: { created: 0 } }],
  })
  try {
    expect(setup.captureCharFrame()).not.toContain("EVO · ready when you are")
  } finally {
    setup.renderer.destroy()
  }
})

test("an untitled session shows the timestamp on its own muted row", async () => {
  // A message makes the session non-idle so the rail stays open; the row
  // layout (title, then timestamp on its own muted row) is what is under test.
  const setup = await mount({ messages: [{ type: "user", id: "msg_1", text: "Hello", time: { created: 0 } }] })
  try {
    const rows = setup.captureCharFrame().split("\n")
    const expected = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(created)
    const index = rows.findIndex((row) => row.includes("New session"))
    expect(index).toBeGreaterThan(-1)
    expect(rows[index]).not.toContain(expected)
    expect(rows.slice(index + 1).some((row) => row.includes(expected))).toBe(true)
  } finally {
    setup.renderer.destroy()
  }
})

test("an idle session with nothing to show collapses the rail", async () => {
  const setup = await mount({ connected: true })
  try {
    const frame = setup.captureCharFrame()
    expect(frame).not.toContain("New session")
    expect(frame).not.toContain("RLM")
    expect(frame).not.toContain("Getting started")
  } finally {
    setup.renderer.destroy()
  }
})

test("the composer frame follows the box style setting", async () => {
  const normal = await mount({ box: "normal" })
  try {
    const frame = normal.captureCharFrame()
    // Normal mirrors upstream OpenCode: left rail, no enclosing box.
    expect(frame).toContain("┃")
    expect(frame).toContain("╹")
    expect(frame).toContain("▀")
    expect(frame).not.toContain("╭")
    expect(frame).not.toContain("┌")
  } finally {
    normal.renderer.destroy()
  }
  const rounded = await mount()
  try {
    expect(rounded.captureCharFrame()).toContain("╭")
  } finally {
    rounded.renderer.destroy()
  }
})

function promptFrame(setup: Awaited<ReturnType<typeof mount>>, corner: string) {
  const lines = setup.captureSpans().lines.map((line) =>
    line.spans.flatMap((span) => {
      // Width-aware expansion: a double-width glyph occupies two cells but
      // carries one character; the continuation cell must still count.
      const chars = [...span.text]
      return Array.from({ length: span.width }, (_, i) => ({
        char: chars[i] ?? "",
        fg: span.fg,
        bg: span.bg,
      }))
    }),
  )
  const top = lines.findIndex((line) => line.some((cell) => cell.char === corner))
  const left = lines[top]!.findIndex((cell) => cell.char === corner)
  const right = lines[top]!.findLastIndex((cell) => cell.char === (corner === "╭" ? "╮" : "┐"))
  const page = lines[top]![0]!.bg
  const fill = lines[top + 1]![left + 1]!.bg
  return { lines, top, left, right, page, fill }
}

test("the rounded composer fills its whole frame rectangle with no gap and no spill", async () => {
  const setup = await mount()
  try {
    const { lines, top, left, right, page, fill } = promptFrame(setup, "╭")
    expect(fill.equals(page)).toBeFalse()
    const bottom = lines.findIndex(
      (line, index) => index > top && line[left]?.char === "╰" && line[right]?.char === "╯",
    )
    expect(bottom).toBeGreaterThan(top)
    // Every cell of the frame rectangle carries the fill: inner area, edge
    // cells and corner cells alike, so there is no dark gap anywhere.
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        expect(lines[row]![column]!.bg.equals(fill)).toBeTrue()
      }
    }
    expect(lines[top]![left]!.char).toBe("╭")
    expect(lines[top]![right]!.char).toBe("╮")
    expect(lines[bottom]![left]!.char).toBe("╰")
    expect(lines[bottom]![right]!.char).toBe("╯")
    for (let row = top + 1; row < bottom; row++) {
      expect(lines[row]![left]!.char).toBe("│")
      expect(lines[row]![right]!.char).toBe("│")
    }
    // Nothing spills outside the rectangle.
    for (let column = left; column <= right; column++) {
      expect(lines[top - 1]![column]!.bg.equals(page)).toBeTrue()
      expect(lines[bottom + 1]![column]!.bg.equals(page)).toBeTrue()
    }
    for (let row = top; row <= bottom; row++) {
      expect(lines[row]![left - 1]!.bg.equals(page)).toBeTrue()
      expect(lines[row]![right + 1]!.bg.equals(page)).toBeTrue()
    }
  } finally {
    setup.renderer.destroy()
  }
})

test("rounded and normal composer heights match", async () => {
  const heights: Record<string, number> = {}
  for (const box of ["rounded", "normal"] as const) {
    const setup = await mount({ box })
    try {
      const lines = setup.captureSpans().lines.map((line) =>
        line.spans.flatMap((span) => {
          const chars = [...span.text]
          return Array.from({ length: span.width }, (_, i) => ({ char: chars[i] ?? "", bg: span.bg }))
        }),
      )
      if (box === "rounded") {
        const top = lines.findIndex((line) => line.some((cell) => cell.char === "╭"))
        const left = lines[top]!.findIndex((cell) => cell.char === "╭")
        const bottom = lines.findIndex((line, index) => index > top && line[left]?.char === "╰")
        heights[box] = bottom - top + 1
      } else {
        const foot = lines.findIndex((line) => line.some((cell) => cell.char === "╹"))
        const left = lines[foot]!.findIndex((cell) => cell.char === "╹")
        let top = foot
        while (top > 0 && lines[top - 1]![left]?.char === "┃") top--
        heights[box] = foot + 1 - top + 1
      }
    } finally {
      setup.renderer.destroy()
    }
  }
  expect(heights.rounded).toBe(heights.normal)
})

test("the normal composer mirrors the upstream rail layout", async () => {
  const setup = await mount({ box: "normal" })
  try {
    const lines = setup.captureSpans().lines.map((line) =>
      line.spans.flatMap((span) => {
        const chars = [...span.text]
        return Array.from({ length: span.width }, (_, i) => ({
          char: chars[i] ?? "",
          fg: span.fg,
          bg: span.bg,
        }))
      }),
    )
    const top = lines.findIndex((line) => line.some((cell) => cell.char === "┃"))
    const left = lines[top]!.findIndex((cell) => cell.char === "┃")
    const page = lines[top]![0]!.bg
    const fill = lines[top]![left + 1]!.bg
    expect(fill.equals(page)).toBeFalse()
    const foot = lines.findIndex((line, index) => index > top && line[left]?.char === "╹")
    expect(foot).toBeGreaterThan(top)
    // Rail rows: heavy rail on the page background, fill immediately right of it.
    for (let row = top; row < foot; row++) {
      expect(lines[row]![left]!.char).toBe("┃")
      expect(lines[row]![left]!.bg.equals(page)).toBeTrue()
      expect(lines[row]![left + 1]!.bg.equals(fill)).toBeTrue()
    }
    // Foot strip: fill-coloured upper halves on the page background.
    expect(lines[foot]![left + 1]!.char).toBe("▀")
    expect(lines[foot]![left + 1]!.fg.equals(fill)).toBeTrue()
    expect(lines[foot]![left + 1]!.bg.equals(page)).toBeTrue()
    // Footer row below the foot, on the page background with no rail.
    const footer = foot + 1
    expect(lines[footer]![left]!.char).not.toBe("┃")
    expect(lines[footer]![left]!.bg.equals(page)).toBeTrue()
    expect(lines[footer]![left + 1]!.bg.equals(page)).toBeTrue()
  } finally {
    setup.renderer.destroy()
  }
})
