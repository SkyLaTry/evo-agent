import { execFile } from "node:child_process"
import { createMemo, createSignal, Match, Switch } from "solid-js"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogHeader, DialogLayout } from "../ui/dialog"
import { DialogAlert } from "../ui/dialog-alert"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { Spinner } from "./spinner"
import { cliCommandArgs } from "../util/cli-command"
import { useConfig } from "../config"
import { t } from "../i18n"

export type MarketplacePackage = { name: string; description?: string; version?: string; downloads?: number }

type Step = "menu" | "search" | "results" | "confirm" | "skill" | "working"

/**
 * Browse npm for plugins and install skills through the same CLI commands as
 * `evo plugin add` / `evo skill add`. Search and install are injectable so
 * the dialog can be exercised without the network or real installs.
 */
export function DialogMarketplace(props: {
  search?: (query: string) => Promise<MarketplacePackage[]>
  installPlugin?: (name: string) => Promise<void>
  installSkill?: (source: string) => Promise<void>
}) {
  const data = useData()
  const location = useLocation()
  const config = useConfig()
  const lang = () => config.data.language
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const [step, setStep] = createSignal<Step>("menu")
  const [query, setQuery] = createSignal("")
  const [results, setResults] = createSignal<MarketplacePackage[]>([])
  const [pending, setPending] = createSignal<MarketplacePackage>()
  const [working, setWorking] = createSignal("")
  const skills = createMemo(
    () => data.location.skill.list(location.current ?? data.location.default()) ?? [],
  )
  const search = props.search ?? searchNpm
  const installPlugin = props.installPlugin ?? ((name: string) => install(["plugin", "add", name]))
  const installSkill = props.installSkill ?? ((source: string) => install(["skill", "add", source]))

  const fail = (title: string, error: unknown) => {
    toast.show({
      variant: "error",
      title,
      message: error instanceof Error ? error.message : String(error),
    })
  }
  const runSearch = (value: string) => {
    setQuery(value)
    setWorking(t(lang(), "marketplace.searching", { query: value || "opencode plugin" }))
    setStep("working")
    void search(value)
      .then((items) => {
        setResults(items)
        setStep("results")
      })
      .catch((error) => {
        fail(t(lang(), "marketplace.searchFailed"), error)
        setStep("search")
      })
  }
  const installSelected = (name: string) => {
    setWorking(t(lang(), "marketplace.installing", { name }))
    setStep("working")
    void installPlugin(name)
      .then(() => {
        toast.show({ variant: "success", message: t(lang(), "marketplace.installed", { name }) })
        dialog.clear()
      })
      .catch((error) => {
        fail(t(lang(), "marketplace.installFailed", { name }), error)
        setStep("results")
      })
  }
  const installSkillSource = (source: string) => {
    setWorking(t(lang(), "marketplace.installing", { name: source }))
    setStep("working")
    void installSkill(source)
      .then(() => {
        toast.show({ variant: "success", message: t(lang(), "marketplace.skillInstalled") })
        dialog.clear()
      })
      .catch((error) => {
        fail(t(lang(), "marketplace.skillInstallFailed"), error)
        setStep("skill")
      })
  }

  return (
    <Switch>
      <Match when={step() === "menu"}>
        <DialogSelect
          title={t(lang(), "marketplace.title")}
          description={t(lang(), "marketplace.description")}
          options={[
            { title: t(lang(), "marketplace.searchPlugins"), value: "plugins" as const, footer: "npm" },
            { title: t(lang(), "marketplace.installSkill"), value: "skill" as const, footer: t(lang(), "marketplace.installedFooter", { count: skills().length }) },
          ]}
          onSelect={(option) => setStep(option.value === "plugins" ? "search" : "skill")}
        />
      </Match>
      <Match when={step() === "search"}>
        <DialogPrompt
          title={t(lang(), "marketplace.searchTitle")}
          placeholder="opencode plugin"
          value={query()}
          onCancel={() => setStep("menu")}
          onConfirm={runSearch}
        />
      </Match>
      <Match when={step() === "results"}>
        <DialogSelect
          title={`npm · ${query() || "opencode plugin"}`}
          searchInTitle
          titlePlaceholder={t(lang(), "marketplace.filterResults")}
          options={results().map((item) => ({
            title: item.name,
            value: item,
            footer: trustSignals(item, lang()),
            description: item.description,
            onSelect: () => {
              setPending(item)
              setStep("confirm")
            },
          }))}
          emptyView={
            <box paddingLeft={2} paddingRight={2}>
              <text fg={theme.text.muted}>{t(lang(), "marketplace.noPackages")}</text>
            </box>
          }
        />
      </Match>
      <Match when={step() === "skill"}>
        <DialogPrompt
          title={t(lang(), "marketplace.installSkill")}
          placeholder={t(lang(), "marketplace.skillPlaceholder")}
          onCancel={() => setStep("menu")}
          onConfirm={installSkillSource}
        />
      </Match>
      <Match when={step() === "confirm"}>
        <DialogAlert
          title={t(lang(), "marketplace.confirmTitle")}
          message={confirmMessage(pending(), lang())}
          onConfirm={() => {
            const item = pending()
            if (item) installSelected(item.name)
            else setStep("results")
          }}
        />
      </Match>
      <Match when={step() === "working"}>
        <DialogLayout header={<DialogHeader title={t(lang(), "marketplace.title")} />}>
          <Spinner color={theme.text.muted}>{working()}</Spinner>
        </DialogLayout>
      </Match>
    </Switch>
  )
}

/** Trust signals for an npm package row: version, popularity and scope. */
function trustSignals(item: MarketplacePackage, lang?: string): string {
  const parts = [item.version]
  if (item.downloads !== undefined) parts.push(`${item.downloads.toLocaleString("en-US")}${t(lang, "marketplace.perWeek")}`)
  if (item.name.startsWith("@opencode/")) parts.push(t(lang, "marketplace.officialScope"))
  return parts.filter(Boolean).join(" · ")
}

/** What the user agrees to when installing: identity plus the trust signals. */
function confirmMessage(item: MarketplacePackage | undefined, lang?: string): string {
  if (!item) return ""
  const signals = trustSignals(item, lang)
  return [
    `evo plugin add ${item.name}`,
    signals ? t(lang, "marketplace.signals", { signals }) : t(lang, "marketplace.signalsNone"),
    t(lang, "marketplace.trustWarning"),
  ].join("\n")
}

/** npm's public search API, limited to the fields a marketplace row uses. */
export async function searchNpm(query: string): Promise<MarketplacePackage[]> {
  const response = await fetch(
    `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query || "opencode plugin")}&size=20`,
  )
  if (!response.ok) throw new Error(`npm registry answered ${response.status}`)
  const body = (await response.json()) as {
    objects?: ReadonlyArray<{
      package?: { name?: string; description?: string; version?: string }
    }>
  }
  const packages = (body.objects ?? []).flatMap((item) =>
    item.package?.name
      ? [{ name: item.package.name, description: item.package.description, version: item.package.version }]
      : [],
  )
  // Popularity is the cheapest trust signal npm search does not return: fetch
  // weekly downloads for the found packages, bounded and degrading silently.
  const downloads = await weeklyDownloads(packages.map((item) => item.name))
  return packages.map((item) => ({ ...item, downloads: downloads.get(item.name) }))
}

async function weeklyDownloads(names: readonly string[]): Promise<Map<string, number>> {
  const entries = await Promise.allSettled(
    names.slice(0, 20).map(async (name) => {
      const response = await fetch(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(name)}`)
      if (!response.ok) throw new Error(String(response.status))
      const body = (await response.json()) as { downloads?: number }
      return [name, body.downloads ?? 0] as const
    }),
  )
  const map = new Map<string, number>()
  for (const result of entries) if (result.status === "fulfilled") map.set(result.value[0], result.value[1])
  return map
}

function install(args: string[]) {
  return new Promise<void>((resolve, reject) => {
    execFile(process.execPath, cliCommandArgs(args), { timeout: 120_000 }, (error) =>
      error ? reject(error) : resolve(),
    )
  })
}
