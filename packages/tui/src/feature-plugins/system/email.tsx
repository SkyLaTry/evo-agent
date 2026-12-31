import { Email } from "@opencode/schema/email"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createSignal, For, Show, onCleanup, onMount } from "solid-js"
import { readCentralConfig, updateCentralConfig } from "../../config/central-config"
import { useClient } from "../../context/client"
import { useLocation } from "../../context/location"
import { useTheme } from "../../context/theme"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import { rpcMessage } from "../../util/rpc"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { SidebarHeading } from "../sidebar/section"
import { useConfig } from "../../config"
import { t } from "../../i18n"

type TestState = { readonly imap: "ok" | "failed"; readonly imapError?: string; readonly smtp: "ok" | "failed"; readonly smtpError?: string }
type Capability = "read" | "write" | "trigger"

function readAccounts(): Record<string, Email.Account> {
  const email = readCentralConfig()?.email
  const accounts = email && typeof email === "object" && "accounts" in email ? (email as { accounts?: unknown }).accounts : undefined
  if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) return {}
  return accounts as Record<string, Email.Account>
}

function writeAccounts(next: Record<string, Email.Account>) {
  const current = { ...(readCentralConfig()?.email ?? {}) } as Record<string, unknown>
  current.accounts = next
  updateCentralConfig("email", current)
}

/** Effective capability: absent means the safe default (read yes, write no, trigger no). */
function effective(account: Email.Account | undefined, capability: Capability): boolean {
  if (!account?.capabilities) return capability === "read"
  return account.capabilities[capability] ?? capability === "read"
}

function EmailPage(props: { context: Plugin.Context; onClose: () => void }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = useTheme()
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const dialog = useDialog()
  const client = useClient()
  const location = useLocation()
  const rpc = client.api.rpc(Email.Definition)
  const rpcOptions = () => ({ location: { directory: location.current?.directory } })

  const [accounts, setAccounts] = createSignal<Record<string, Email.Account>>(readAccounts())
  const [secrets, setSecrets] = createSignal<Record<string, boolean>>({})
  const [tests, setTests] = createSignal<Record<string, TestState>>({})
  const [oauthStates, setOauthStates] = createSignal<Record<string, Email.OAuthStatusView>>({})
  const [selected, setSelected] = createSignal(0)
  let pollTimer: ReturnType<typeof setInterval> | undefined
  onCleanup(() => {
    if (pollTimer) clearInterval(pollTimer)
  })

  const refreshSecrets = () => {
    rpc
      .secrets({}, rpcOptions())
      .then((result) => setSecrets(Object.fromEntries(result.accounts.map((entry) => [entry.account, entry.stored]))))
      .catch((error) => toast.show({ variant: "error", title: t(lang(), "email.secretReadFailed"), message: rpcMessage(error) }))
  }
  onMount(refreshSecrets)

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = undefined
  }

  /** Device-flow sign-in: the server polls Microsoft in the background; the row shows the state. */
  const signIn = (key: string) => {
    rpc
      .oauthStart({ account: key }, rpcOptions())
      .then((status) => {
        setOauthStates((current) => ({ ...current, [key]: status }))
        if (status.state !== "pending") {
          toast.show({
            variant: status.state === "authorized" ? "success" : "error",
            title: t(lang(), "email.signInStatus", { key, state: status.state }),
            message: status.error ?? "",
          })
          if (status.state === "authorized") refreshSecrets()
          return
        }
        stopPolling()
        pollTimer = setInterval(() => {
          rpc
            .oauthStatus({ account: key }, rpcOptions())
            .then((latest) => {
              setOauthStates((current) => ({ ...current, [key]: latest }))
              if (latest.state !== "pending") {
                stopPolling()
                toast.show({
                  variant: latest.state === "authorized" ? "success" : "error",
                  title: t(lang(), "email.signInStatus", { key, state: latest.state }),
                  message: latest.error ?? "",
                })
                if (latest.state === "authorized") refreshSecrets()
              }
            })
            .catch((error) => {
              stopPolling()
              toast.show({ variant: "error", title: t(lang(), "email.signInCheckFailed"), message: rpcMessage(error) })
            })
        }, 3000)
        dialog.replace(() => (
          <DialogPrompt
            title={`Sign in "${key}"`}
            subtitle={
              status.userCode
                ? `Open ${status.verificationUri ?? "the verification page"} and enter code: ${status.userCode}`
                : `Complete the sign-in in the browser window that opened${status.verificationUri ? ` (${status.verificationUri})` : ""}`
            }
            busy
            busyText="waiting for authorization…"
            onConfirm={() => dialog.clear()}
            onCancel={() => dialog.clear()}
          />
        ))
      })
      .catch((error) => toast.show({ variant: "error", title: t(lang(), "email.signInFailed"), message: rpcMessage(error) }))
  }

  const keys = () => Object.keys(accounts())
  // The record's auth may be absent: the provider preset decides (hotmail defaults to oauth).
  const usesOAuth = (key: string) => {
    const record = accounts()[key]
    if (!record) return false
    return record.auth ? record.auth === "oauth" : Email.presets[record.provider ?? "generic"].auth === "oauth"
  }
  const move = (delta: number) => {
    const total = keys().length
    if (total === 0) return
    setSelected((value) => (value + delta + total) % total)
  }

  const persist = (next: Record<string, Email.Account>, message?: string) => {
    try {
      writeAccounts(next)
    } catch (error) {
      toast.error(error)
      return false
    }
    setAccounts(readAccounts())
    if (message) toast.show({ variant: "success", message })
    return true
  }

  const toggleCapability = (key: string, capability: Capability) => {
    const current = accounts()[key]
    if (!current) return
    const capabilities = { ...(current.capabilities ?? {}), [capability]: !effective(current, capability) }
    persist({ ...accounts(), [key]: { ...current, capabilities } }, `${key}: ${capability} ${capabilities[capability] ? "enabled" : "disabled"}`)
  }

  const removeAccount = (key: string) => {
    dialog.replace(() => (
      <DialogConfirm
        title={`Remove email account "${key}"`}
        message="The account record leaves the central config. Its stored secret stays in the credential store until replaced; re-adding the same key reuses it."
        onConfirm={() => {
          const next = { ...accounts() }
          delete next[key]
          persist(next, `${key} removed`)
          dialog.clear()
        }}
        onCancel={() => dialog.clear()}
      />
    ))
  }

  const testAccount = (key: string) => {
    rpc
      .test({ account: key }, rpcOptions())
      .then((result) => {
        setTests((current) => {
          const next = { ...current }
          for (const entry of result.results)
            next[entry.account] = { imap: entry.imap, ...(entry.imapError && { imapError: entry.imapError }), smtp: entry.smtp, ...(entry.smtpError && { smtpError: entry.smtpError }) }
          return next
        })
        const failed = result.results.filter((entry) => entry.imap === "failed" || entry.smtp === "failed")
        if (failed.length === 0) toast.show({ variant: "success", message: t(lang(), "email.bothConnect", { key }) })
        else toast.show({ variant: "error", title: t(lang(), "email.connFailed", { key }), message: failed.map((entry) => `${entry.imap === "failed" ? "IMAP" : ""}${entry.imap === "failed" && entry.smtp === "failed" ? "+" : ""}${entry.smtp === "failed" ? "SMTP" : ""}: ${entry.imapError ?? entry.smtpError ?? "unknown"}`).join("\n") })
      })
      .catch((error) => toast.show({ variant: "error", title: t(lang(), "email.testFailed"), message: rpcMessage(error) }))
  }

  const storeSecret = (key: string) => {
    dialog.replace(() => (
      <DialogPrompt
        title={`App password for "${key}"`}
        subtitle="Input is masked and goes straight to the server credential store (private database), never in the config file or through the model."
        placeholder="app password"
        secret
        onConfirm={(value) => {
          dialog.clear()
          if (!value.trim()) return
          rpc
            .setSecret({ account: key, password: value.trim() }, rpcOptions())
            .then(() => {
              toast.show({ variant: "success", message: `${key}: secret stored` })
              refreshSecrets()
            })
            .catch((error) => toast.show({ variant: "error", title: t(lang(), "email.secretStoreFailed"), message: rpcMessage(error) }))
        }}
        onCancel={() => dialog.clear()}
      />
    ))
  }

  const addAccount = () => {
    dialog.replace(() => (
      <DialogSelect
        title="Add email account"
        options={[
          { title: "Gmail", value: "gmail" as const, footer: t(lang(), "email.footerGmail") },
          { title: "Hotmail / Outlook", value: "hotmail" as const, footer: t(lang(), "email.footerHotmail") },
          { title: "Proton (Bridge)", value: "proton" as const, footer: t(lang(), "email.footerProton") },
          { title: "Generic IMAP/SMTP", value: "generic" as const, footer: t(lang(), "email.footerGeneric") },
        ]}
        onSelect={(option) => {
          const provider = option.value as Email.ProviderID
          dialog.replace(() => (
            <DialogPrompt
              title={`Mailbox address for "${provider}"`}
              placeholder="you@example.com"
              onConfirm={(value) => {
                const username = value.trim()
                if (!username) return
                const key = username.split("@")[0]?.trim()
                if (!key) {
                  toast.show({ variant: "error", message: t(lang(), "email.keyDeriveFailed") })
                  return
                }
                if (accounts()[key]) {
                  toast.show({ variant: "error", message: `Account "${key}" already exists` })
                  return
                }
                const finish = (host?: string, clientId?: string) => {
                  const record: Email.Account = {
                    provider,
                    username,
                    ...(host && { host }),
                    // A client id means OAuth; without one the provider preset's default auth applies.
                    ...(clientId && { auth: "oauth" as const, clientId }),
                  }
                  persist({ ...accounts(), [key]: record }, `${key} added — store its secret and toggle capabilities as needed`)
                  dialog.clear()
                }
                if (provider === "generic")
                  dialog.replace(() => (
                    <DialogPrompt
                      title={`IMAP/SMTP host for "${username}"`}
                      placeholder="imap.example.com"
                      onConfirm={(host) => finish(host.trim() || undefined)}
                      onCancel={() => dialog.clear()}
                    />
                  ))
                else if (provider === "hotmail" || provider === "gmail")
                  dialog.replace(() => (
                    <DialogPrompt
                      title={`OAuth client id for "${username}"`}
                      subtitle={
                        provider === "gmail"
                          ? "Optional: create a Desktop app client at console.cloud.google.com/apis/credentials; leave empty to use an app password instead"
                          : "Register a free app at portal.azure.com and paste its client id; required for sign-in (o)"
                      }
                      placeholder="client id"
                      onConfirm={(clientId) => finish(undefined, clientId.trim() || undefined)}
                      onCancel={() => dialog.clear()}
                    />
                  ))
                else finish()
              }}
              onCancel={() => dialog.clear()}
            />
          ))
        }}
      />
    ))
  }

  const testSelected = () => {
    const key = keys()[selected()]
    if (key) testAccount(key)
  }

  props.context.keymap.layer(() => ({
    commands: [
      { bind: "escape", title: "back", run: props.onClose },
      { bind: "up", title: t(lang(), "email.prevAccount"), group: "Email", run: () => move(-1) },
      { bind: "down", title: t(lang(), "email.nextAccount"), group: "Email", run: () => move(1) },
      { bind: "return", title: t(lang(), "email.testConnection"), group: "Email", run: testSelected },
      { bind: "a", title: t(lang(), "integration.addAccount"), group: "Email", run: addAccount },
      { bind: "t", title: t(lang(), "email.testConnection"), group: "Email", run: testSelected },
      { bind: "s", title: t(lang(), "email.storePassword"), group: "Email", run: () => { const key = keys()[selected()]; if (key) storeSecret(key) } },
      { bind: "o", title: "OAuth sign-in", group: "Email", run: () => { const key = keys()[selected()]; if (key && usesOAuth(key)) signIn(key); else toast.show({ variant: "error", message: "the selected account does not use OAuth auth" }) } },
      { bind: "x", title: t(lang(), "email.removeAccount"), group: "Email", run: () => { const key = keys()[selected()]; if (key) removeAccount(key) } },
    ],
  }))

  const width = () => Math.min(dimensions().width - 4, 110)
  const capabilityChip = (key: string, capability: Capability, label: string) => {
    const on = effective(accounts()[key], capability)
    return (
      <text
        fg={on ? theme.text.feedback.success.base : theme.text.muted}
        attributes={on ? TextAttributes.BOLD : TextAttributes.NONE}
        wrapMode="none"
        onMouseUp={() => toggleCapability(key, capability)}
      >
        [{label}]
      </text>
    )
  }
  const statusDot = (state: string) =>
    state === "ok" || state === "authorized"
      ? theme.text.feedback.success.base
      : state === "failed" || state === "error"
        ? theme.text.feedback.error.base
        : theme.text.feedback.warning.base

  return (
    <box width="100%" height="100%" padding={1} flexDirection="column" gap={1} backgroundColor={theme.background.base}>
      <SidebarHeading title="Email" theme={theme}>
        <Show when={keys().length > 0}>
          <text fg={theme.text.muted} wrapMode="none">
            {keys().length} account{keys().length === 1 ? "" : "s"} ·{" "}
            {keys().filter((key) => secrets()[key]).length} with secret
          </text>
        </Show>
      </SidebarHeading>
      <text fg={theme.text.muted} wrapMode="word">
        Connected mailboxes. Capabilities are the agent's control surface: [R] read, [W] send, [T] new-mail triggers.
        Click a chip to toggle it; records live in the central config and the server hot-reloads them.
      </text>
      <Show when={keys().length === 0}>
        <text fg={theme.text.muted} wrapMode="word">
          No accounts yet — press a to connect one.
        </text>
      </Show>
      <For each={keys()}>
        {(key, index) => {
          const account = () => accounts()[key]
          const test = () => tests()[key]
          const trigger = () => account()?.trigger
          const isSelected = () => selected() === index()
          return (
            <box
              width={width()}
              flexDirection="row"
              gap={1}
              backgroundColor={isSelected() ? theme.background.raised.high : undefined}
              onMouseOver={() => setSelected(index())}
              onMouseUp={() => setSelected(index())}
            >
              <text fg={isSelected() ? theme.text.base : theme.text.muted} wrapMode="none">
                {isSelected() ? "▸" : " "}
              </text>
              <text fg={secrets()[key] ? theme.text.feedback.success.base : theme.text.muted} wrapMode="none">
                {secrets()[key] ? "●" : "○"}
              </text>
              <text fg={isSelected() ? theme.text.feedback.info.base : theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none">
                {key}
              </text>
              <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={1} minWidth={0}>
                {account()?.provider ?? "generic"} · {account()?.username ?? key}
              </text>
              {capabilityChip(key, "read", "R")}
              {capabilityChip(key, "write", "W")}
              {capabilityChip(key, "trigger", "T")}
              <Show when={trigger()}>
                {(value) => {
                  const target = value().target
                  const folders = value().folders
                  const pollMs = value().pollMs
                  return (
                    <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={1} minWidth={0}>
                      {`trigger: ${target?.sessionID ?? target?.agent ?? "unset"}${folders?.length ? ` · ${folders.join(",")}` : ""}${pollMs ? ` · ${Math.round(pollMs / 1000)}s` : ""}`}
                    </text>
                  )
                }}
              </Show>
              <Show when={test()}>
                {(value) => (
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    <text fg={statusDot(value().imap)} wrapMode="none">
                      IMAP {value().imap}
                    </text>
                    <text fg={statusDot(value().smtp)} wrapMode="none">
                      SMTP {value().smtp}
                    </text>
                  </box>
                )}
              </Show>
              <Show when={oauthStates()[key]}>
                {(value) => (
                  <text fg={statusDot(value().state)} wrapMode="none" truncate flexShrink={1} minWidth={0}>
                    {value().state === "pending" ? `sign-in: ${value().userCode ?? ""}` : `sign-in: ${value().state}${value().error ? ` (${value().error})` : ""}`}
                  </text>
                )}
              </Show>
            </box>
          )
        }}
      </For>
      <box flexDirection="column" gap={0}>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          ↑↓ select · enter/t test · s secret · o sign in · x remove · a add · esc closes
        </text>
        <Show when={keys().length > 0}>
          <text fg={theme.text.muted} wrapMode="none" truncate>
            Secrets never touch the config file: they live in the credential store under `email:&lt;key&gt;`.
          </text>
        </Show>
      </box>
    </box>
  )
}

export default Plugin.define({
  id: "evo.email.manager",
  setup(context) {
    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    context.ui.router.register({
      name: "email",
      render: () => <EmailPage context={context} onClose={() => context.ui.router.navigate(previous())} />,
    })
    context.ui.slot({
      append: "app",
      render() {
        const langConfig = useConfig()
        const lang = () => langConfig.data.language
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "email.open",
              title: t(lang(), "email.title"),
              group: "System",
              slash: { name: "email" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                if (current.type === "plugin" && current.name === "email") return
                setPrevious({ ...context.ui.router.current() })
                context.ui.dialog.clear()
                context.ui.router.navigate({ type: "plugin", name: "email" })
              },
            },
          ],
        }))
        return null
      },
    })
  },
})