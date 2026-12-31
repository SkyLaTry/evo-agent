import { onCleanup } from "solid-js"
import { useThemes } from "../context/theme"
import { useToast } from "../ui/toast"
import { useConfig } from "../config"
import { t } from "../i18n"

export function ThemeErrorToast() {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const themes = useThemes()
  const toast = useToast()

  onCleanup(
    themes.onError(({ name, error }) =>
      toast.show({
        variant: "error",
        title: t(lang(), "themeError.loadFailed", { name }),
        message: error.message,
      }),
    ),
  )

  return null
}
