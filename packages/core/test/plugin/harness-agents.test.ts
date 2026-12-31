import { describe, expect, test } from "bun:test"
import { AgentHarness } from "@opencode/schema/agent-harness"
import { startBridge } from "@opencode/core/plugin/harness-agents/bridge"
import { parseOptIn } from "@opencode/core/plugin/harness-agents/index"

const BANNED = [
  "--dangerously-skip-permissions",
  "--allow-dangerously-skip-permissions",
  "--yolo",
  "bypassPermissions",
]

describe("harness contracts", () => {
  test("claude-code runs with manual permissions and no contract bypasses permissions", () => {
    const claude = AgentHarness.Definitions.find((definition) => definition.id === "claude-code")
    expect(claude?.contract?.argv).toEqual(["claude", "-p", "--permission-mode", "manual", "{prompt}"])
    for (const definition of AgentHarness.Definitions) {
      for (const token of BANNED) expect(definition.contract?.argv.join(" ") ?? "").not.toContain(token)
    }
  })
})

describe("agent-0 service harness", () => {
  test("the definition carries the HTTP service shape and no CLI contract", () => {
    const agentZero = AgentHarness.Definitions.find((definition) => definition.id === "agent-0")
    expect(agentZero?.contract).toBeUndefined()
    expect(agentZero?.service).toEqual({
      baseURL: "http://127.0.0.1:5080",
      messagePath: "/api/api_message",
      settingsPath: "/api/settings_get",
      responseField: "response",
      csrfPath: "/api/csrf_token",
      modelConfigPath: "/api/plugins/_model_config/model_config_set",
    })
  })

  test("parseOptIn carries the service url and apiKey", () => {
    expect(parseOptIn({ enabled: true, url: " http://127.0.0.1:5080 ", apiKey: " token " })).toEqual({
      enabled: true,
      url: "http://127.0.0.1:5080",
      apiKey: "token",
    })
  })

  test("parseOptIn carries the chat and utility models", () => {
    expect(
      parseOptIn({
        enabled: true,
        chatModel: { provider: "other", name: "local:model", apiBase: "http://host.docker.internal:10100/inference/v1" },
        utilityModel: { provider: "other", name: "local:model" },
      }),
    ).toEqual({
      enabled: true,
      chatModel: { provider: "other", name: "local:model", apiBase: "http://host.docker.internal:10100/inference/v1" },
      utilityModel: { provider: "other", name: "local:model" },
    })
    expect(parseOptIn({ enabled: true, chatModel: { name: "missing-provider" } })).toEqual({ enabled: true })
  })

  test("a service harness answers through its message endpoint with the token from settings", async () => {
    let seenKey: string | null = null
    const fake = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === "/api/settings_get") {
          return Response.json({ settings: { mcp_server_token: "picked-token" } })
        }
        if (url.pathname === "/api/api_message") {
          seenKey = request.headers.get("X-API-KEY")
          if (!seenKey) return new Response("API key required", { status: 401 })
          const body = (await request.json()) as { message?: string }
          return Response.json({ context_id: "ctx-1", response: `echo: ${body.message}` })
        }
        return new Response("nope", { status: 404 })
      },
    })
    const bridge = startBridge({
      token: "test-token",
      timeoutMs: 5_000,
      resolve: () => ({
        baseURL: `http://127.0.0.1:${fake.port}`,
        messagePath: "/api/api_message",
        settingsPath: "/api/settings_get",
        responseField: "response",
      }),
    })
    try {
      const response = await fetch(`${bridge.baseURL("agent-0")}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${bridge.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hello a0" }] }),
      })
      expect(response.status).toBe(200)
      const body = (await response.json()) as { choices: Array<{ message: { content: string } }> }
      expect(body.choices[0]?.message.content).toBe("echo: user: hello a0")
      expect(seenKey ?? "").toBe("picked-token")
    } finally {
      bridge.stop()
      fake.stop(true)
    }
  })
})

describe("harness bridge", () => {
  test("/models advertises the default model and requires the bearer token", async () => {
    const bridge = startBridge({
      token: "test-token",
      timeoutMs: 5_000,
      resolve: (harnessID) =>
        AgentHarness.Definitions.find((definition) => definition.id === harnessID)?.contract,
    })
    try {
      const url = `${bridge.baseURL("claude-code")}/models`
      expect((await fetch(url)).status).toBe(401)
      expect((await fetch(url, { headers: { authorization: "Bearer wrong" } })).status).toBe(401)
      const response = await fetch(url, { headers: { authorization: `Bearer ${bridge.token}` } })
      expect(response.status).toBe(200)
      expect(((await response.json()) as { data: Array<{ id: string }> }).data.map((model) => model.id)).toEqual([
        "default",
      ])
    } finally {
      bridge.stop()
    }
  })

  test("a stderr-heavy harness still completes while stdout is read concurrently", async () => {
    const bridge = startBridge({
      token: "test-token",
      timeoutMs: 3_000,
      resolve: () => ({
        argv: ["/bin/sh", "-c", "printf out; head -c 200000 /dev/zero | tr '\\0' e >&2", "{prompt}"],
        prompt: "argv",
        output: "text",
      }),
    })
    try {
      const response = await fetch(`${bridge.baseURL("fake")}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${bridge.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      })
      expect(response.status).toBe(200)
      const body = (await response.json()) as { choices: Array<{ message: { content: string } }> }
      expect(body.choices[0]?.message.content).toBe("out")
    } finally {
      bridge.stop()
    }
  })
})
