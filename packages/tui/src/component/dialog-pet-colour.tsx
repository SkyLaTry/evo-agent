import { createMemo } from "solid-js"
import { DialogSelect } from "../ui/dialog-select"
import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { useToast } from "../ui/toast"
import { PET_AVATAR_PRESETS, resolvePetColor } from "../feature-plugins/sidebar/pet-colours"
import { t } from "../i18n"

const CUSTOM = "__custom"

/** `/pet-colour`: the YODIA pet's colour presets, searched by name or hex; Enter applies, Escape cancels. */
export function DialogPetColour() {
  const config = useConfig()
  const lang = () => config.data.language
  const theme = useTheme()
  const toast = useToast()

  const options = createMemo(() => {
    const current = (config.data.pet?.colour ?? "").toLowerCase()
    return [
      ...PET_AVATAR_PRESETS.map((preset) => ({
        title: preset.name,
        value: preset.hex,
        searchText: preset.hex,
        current: preset.hex.toLowerCase() === current,
        titleView: (
          <>
            <span style={{ fg: theme.text.muted }}>█</span> {preset.name}{" "}
            <span style={{ fg: theme.text.muted }}>{preset.hex}</span>
          </>
        ),
      })),
      {
        title: t(lang(), "petColour.customHex"),
        value: CUSTOM,
        searchText: "custom hex",
        current: current.length > 0 && !PET_AVATAR_PRESETS.some((preset) => preset.hex.toLowerCase() === current),
      },
    ]
  })

  const apply = (hex: string, name: string | undefined) => {
    const value = hex.length > 0 ? hex : undefined
    config
      .update((draft) => {
        if (value === undefined) {
          if (draft.pet) delete draft.pet.colour
          return
        }
        if (!draft.pet) draft.pet = {}
        draft.pet.colour = value
      })
      .then(() => toast.show({ message: name ?? `Pet colour ${value}`, variant: "success" }))
      .catch(toast.error)
  }

  return (
    <DialogSelect
      title={t(lang(), "petColour.title")}
      description="The sidebar pet's tint, like the original /pet-colour picker"
      placeholder={t(lang(), "petColour.search")}
      options={options()}
      onSelect={(option) => {
        if (option.value === CUSTOM) {
          toast.show({ message: t(lang(), "petColour.customHint"), variant: "info" })
          return
        }
        const match = resolvePetColor(String(option.value))
        if (match) apply(match.hex, match.name)
      }}
      onCancel={() => {}}
    />
  )
}
