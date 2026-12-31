import type { SessionMessageAssistant } from "@opencode/client"

export type ProviderUsageRow = {
  providerID: string
  /** Distinct models seen for this provider, in first-seen order. */
  models: string[]
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** Assistant messages that carry usage for this provider. */
  messages: number
}

export type ProviderUsageInput = {
  sessions: readonly { id: string }[]
  /** Every assistant message of a session, in the server's order. */
  messages: (sessionID: string) => readonly SessionMessageAssistant[]
}

/**
 * Per-provider usage from local session receipts alone: no account, no console,
 * no vendor meter — what the machine actually spent and streamed. Providers are
 * ordered by cost then tokens so the busiest seat leads.
 */
export function providerUsageRows(input: ProviderUsageInput): ProviderUsageRow[] {
  const rows = new Map<string, ProviderUsageRow & { modelSet: Set<string> }>()
  for (const session of input.sessions) {
    for (const message of input.messages(session.id)) {
      if (message.type !== "assistant") continue
      const providerID = message.model.providerID
      const row =
        rows.get(providerID) ??
        (() => {
          const created: ProviderUsageRow & { modelSet: Set<string> } = {
            providerID,
            models: [],
            modelSet: new Set<string>(),
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            messages: 0,
          }
          rows.set(providerID, created)
          return created
        })()
      row.messages += 1
      row.inputTokens += message.tokens?.input ?? 0
      row.outputTokens += message.tokens?.output ?? 0
      row.costUsd += message.cost ?? 0
      if (!row.modelSet.has(message.model.id)) {
        row.modelSet.add(message.model.id)
        row.models.push(message.model.id)
      }
    }
  }
  return [...rows.values()]
    .map(({ modelSet: _modelSet, ...row }) => row)
    .toSorted((a, b) => b.costUsd - a.costUsd || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens))
}

/** The lifetime token total across providers, for a header line. */
export function totalTokens(rows: readonly ProviderUsageRow[]) {
  return rows.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0)
}

/** The lifetime cost across providers, for a header line. */
export function totalCost(rows: readonly ProviderUsageRow[]) {
  return rows.reduce((sum, row) => sum + row.costUsd, 0)
}