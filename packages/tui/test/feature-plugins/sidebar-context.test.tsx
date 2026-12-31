/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { SidebarContext } from "../../src/feature-plugins/sidebar/context"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"



function context(options?: { cost?: number; tokens?: number }) {
  const color = RGBA.fromInts(200, 200, 200)
  return {
    theme: { text: { base: color, muted: color }, border: { base: color } },
    data: {
      session: {
        get: () => ({ location: { directory: "/workspace" } }),
        cost: () => options?.cost ?? 0,
        message: {
          list: () =>
            options?.tokens
              ? [
                  {
                    id: "message",
                    type: "assistant",
                    model: { providerID: "provider", id: "model" },
                    tokens: {
                      input: options.tokens,
                      output: 0,
                      reasoning: 0,
                      cache: { read: 0, write: 0 },
                    },
                  },
                ]
              : [],
        },
      },
      location: {
        model: { list: () => [] },
      },
    },
  } as unknown as Context
}

test("sidebar omits context before usage is available", async () => {
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarContext context={context()} sessionID="session" /></ConfigProvider>, {
    width: 42,
    height: 8,
  })

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("Context")
    expect(app.captureCharFrame()).not.toContain("Not measured")
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar shows available context usage", async () => {
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarContext context={context({ tokens: 1234 })} sessionID="session" /></ConfigProvider>, {
    width: 42,
    height: 8,
  })

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Context")
    expect(app.captureCharFrame()).toContain("1,234 tokens")
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar shows no tok/s row — the live rate lives in Activity", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const t0 = Date.now() - 10_000
  const ctx = {
    theme: { text: { base: color, muted: color }, border: { base: color } },
    data: {
      session: {
        get: () => ({ location: { directory: "/workspace" } }),
        cost: () => 0,
        message: {
          list: () => [
            {
              id: "m1",
              type: "assistant",
              model: { providerID: "provider", id: "model" },
              tokens: { input: 1_000, output: 260, reasoning: 0, cache: { read: 0, write: 0 } },
              time: { created: t0, firstToken: t0 + 1_000, streamed: t0 + 3_000, completed: t0 + 3_500 },
            },
          ],
        },
      },
      location: { model: { list: () => [] } },
    },
  } as unknown as Context
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarContext context={ctx} sessionID="session" /></ConfigProvider>, { width: 42, height: 10 })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("tokens")
    // A settled step's historical rate is old data here; only Activity's
    // live counter may show a rate, and only while tokens actually stream.
    expect(frame).not.toContain("tok/s")
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar shows cold start, warm cache hit %, and subagent spend breakdown", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const makeCtx = (opts: {
    input: number
    cacheRead: number
    cacheWrite?: number
    cost: number
    subagentCost: number
    supportsCache?: boolean
  }) =>
    ({
      theme: { text: { base: color, muted: color }, border: { base: color } },
      data: {
        session: {
          get: () => ({ location: { directory: "/workspace" }, cost: opts.cost }),
          cost: () => opts.cost + opts.subagentCost,
          message: {
            list: () => [
              {
                id: "m1",
                type: "assistant",
                model: { providerID: "opencode", id: "deepseek-v4.1-flash" },
                tokens: {
                  input: opts.input,
                  output: 50,
                  reasoning: 0,
                  cache: { read: opts.cacheRead, write: opts.cacheWrite ?? 0 },
                },
              },
            ],
          },
        },
        location: {
          model: {
            list: () =>
              opts.supportsCache
                ? [{ providerID: "opencode", id: "deepseek-v4.1-flash", limit: { context: 128_000 }, cost: [{ input: 0.12, output: 0.48, cache: { read: 0.0024, write: 0 } }] }]
                : [],
          },
        },
      },
    }) as unknown as Context

  // Non-caching provider (no cache pricing and zero cache tokens) must not show a false "cold start" label.
  const noCache = await testRender(
    () => <ConfigProvider config={createTuiResolvedConfig()}><SidebarContext context={makeCtx({ input: 5000, cacheRead: 0, cost: 0.1, subagentCost: 0 })} sessionID="s0" /></ConfigProvider>,
    { width: 42, height: 10 },
  )
  try {
    await noCache.renderOnce()
    expect(noCache.captureCharFrame()).not.toContain("cold start")
    expect(noCache.captureCharFrame()).not.toContain("cached")
  } finally {
    noCache.renderer.destroy()
  }

  // Caching model on cold start (or with cacheWrite > 0) shows "cold start · 0% cached".
  const cold = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarContext
        context={makeCtx({ input: 5000, cacheRead: 0, cost: 0.1, subagentCost: 0, supportsCache: true })}
        sessionID="s1"
      />
      </ConfigProvider>
    ),
    { width: 42, height: 10 },
  )
  try {
    await cold.renderOnce()
    expect(cold.captureCharFrame()).toContain("cold start · 0% cached")
    expect(cold.captureCharFrame()).not.toContain("subagents")
  } finally {
    cold.renderer.destroy()
  }

  const warm = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarContext
        context={makeCtx({ input: 100, cacheRead: 99_900, cost: 0.12, subagentCost: 0.45 })}
        sessionID="s2"
      />
      </ConfigProvider>
    ),
    { width: 42, height: 10 },
  )
  try {
    await warm.renderOnce()
    const frame = warm.captureCharFrame()
    expect(frame).toContain("99.9% cached")
    expect(frame).toContain("$0.57 spent")
    expect(frame).toContain("$0.45 subagents")
  } finally {
    warm.renderer.destroy()
  }
})

test("sidebar Context hover shows the exact current / max meter", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const ctx = {
    theme: { text: { base: color, muted: color }, border: { base: color } },
    data: {
      session: {
        get: () => ({ location: { directory: "/workspace" }, cost: 0 }),
        cost: () => 0,
        message: {
          list: () => [
            {
              id: "m1",
              type: "assistant",
              model: { providerID: "provider", id: "model" },
              tokens: { input: 1_000, output: 260, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ],
        },
      },
      location: {
        model: {
          list: () => [{ providerID: "provider", id: "model", limit: { context: 128_000 } }],
        },
      },
    },
  } as unknown as Context
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarContext context={ctx} sessionID="session" /></ConfigProvider>, {
    width: 42,
    height: 10,
  })
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("1,260 tokens")
    expect(app.captureCharFrame()).not.toContain("1,260 / 128,000")
    const lines = app.captureCharFrame().split("\n")
    const row = lines.findIndex((line) => line.includes("Context"))
    expect(row).toBeGreaterThanOrEqual(0)
    await app.mockMouse.moveTo(lines[row]!.indexOf("Context"), row)
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("1,260 / 128,000 tokens")
  } finally {
    app.renderer.destroy()
  }
})