

/**
 * The sidebar pet's colour presets, ported from the YODIA project's
 * `/pet-colour` picker (`yodia_old_dev/yodia/src/tui/pet-avatar-presets.ts`),
 * with the two duplicate hexes removed and a plain "Default" entry added so
 * the picker can offer returning to the EVO brand green.
 */
export interface PetAvatarPreset {
  readonly name: string
  readonly hex: string
}

export const PET_AVATAR_PRESETS: readonly PetAvatarPreset[] = [
  { name: "Default green", hex: "#50FA7B" },
  { name: "Matrix green", hex: "#00FF41" },
  { name: "Spring green", hex: "#00FA9A" },
  { name: "Mint", hex: "#98FF98" },
  { name: "Seafoam", hex: "#2E8B57" },
  { name: "Emerald", hex: "#50C878" },
  { name: "Forest", hex: "#228B22" },
  { name: "Lime", hex: "#32CD32" },
  { name: "Chartreuse", hex: "#7FFF00" },
  { name: "Cyan", hex: "#00FFFF" },
  { name: "Electric cyan", hex: "#00F5FF" },
  { name: "Turquoise", hex: "#40E0D0" },
  { name: "Teal", hex: "#008080" },
  { name: "Sky blue", hex: "#87CEEB" },
  { name: "Dodger blue", hex: "#1E90FF" },
  { name: "Royal blue", hex: "#4169E1" },
  { name: "Navy", hex: "#000080" },
  { name: "Indigo", hex: "#4B0082" },
  { name: "Purple", hex: "#D946F9" },
  { name: "Violet", hex: "#8B00FF" },
  { name: "Orchid", hex: "#DA70D6" },
  { name: "Magenta", hex: "#FF00FF" },
  { name: "Hot pink", hex: "#FF69B4" },
  { name: "Rose", hex: "#FF1493" },
  { name: "Coral", hex: "#FF7F50" },
  { name: "Salmon", hex: "#FA8072" },
  { name: "Tomato", hex: "#FF6347" },
  { name: "Orange", hex: "#D84315" },
  { name: "Amber", hex: "#FFBF00" },
  { name: "Gold", hex: "#FFD700" },
  { name: "Yellow", hex: "#FFFF00" },
  { name: "Lemon", hex: "#FFF44F" },
  { name: "Cream", hex: "#FFFDD0" },
  { name: "White smoke", hex: "#F5F5F5" },
  { name: "Silver", hex: "#C0C0C0" },
  { name: "Slate", hex: "#708090" },
  { name: "Charcoal", hex: "#36454F" },
  { name: "Chocolate", hex: "#7B3F00" },
  { name: "Brown", hex: "#8B4513" },
  { name: "Rust", hex: "#B7410E" },
  { name: "Crimson", hex: "#DC143C" },
  { name: "Red", hex: "#FF0000" },
  { name: "Dark red", hex: "#8B0000" },
  { name: "Maroon", hex: "#800000" },
  { name: "Lavender", hex: "#E6E6FA" },
  { name: "Periwinkle", hex: "#CCCCFF" },
  { name: "Peach", hex: "#FFCBA4" },
  { name: "Honey", hex: "#FFC30B" },
  { name: "Olive", hex: "#808000" },
  { name: "Khaki", hex: "#F0E68C" },
  { name: "Copper", hex: "#B87333" },
  { name: "Bronze", hex: "#CD7F32" },
  { name: "Platinum", hex: "#E5E4E2" },
  { name: "Ice blue", hex: "#A5F2F3" },
  { name: "Neon green", hex: "#39FF14" },
  { name: "Neon pink", hex: "#FF10F0" },
  { name: "Neon orange", hex: "#FF6700" },
  { name: "Ultraviolet", hex: "#7F00FF" },
  { name: "Deep pink", hex: "#FF006E" },
  { name: "Aqua marine", hex: "#7FFFD4" },
  { name: "Steel blue", hex: "#4682B4" },
  { name: "Midnight blue", hex: "#191970" },
  { name: "Wine", hex: "#722F37" },
  { name: "Sand", hex: "#C2B280" },
  { name: "Moss", hex: "#8A9A5B" },
  { name: "Jade", hex: "#00A86B" },
  { name: "Azure", hex: "#007FFF" },
  { name: "Sapphire", hex: "#0F52BA" },
  { name: "Ruby", hex: "#E0115F" },
  { name: "Topaz", hex: "#FFC87C" },
  { name: "Amethyst", hex: "#9966CC" },
  { name: "Grape", hex: "#6F2DA8" },
  { name: "Berry", hex: "#8A2BE2" },
  { name: "Sunset orange", hex: "#FD5E53" },
  { name: "Fire", hex: "#FF4500" },
  { name: "Lava", hex: "#CF1020" },
  { name: "Obsidian", hex: "#1C1C1C" },
  { name: "Malachite", hex: "#0BDA51" },
  { name: "Tangerine", hex: "#F28500" },
  { name: "Denim", hex: "#1560BD" },
  { name: "Mulberry", hex: "#C54B8C" },
  { name: "Gunmetal", hex: "#2C3539" },
  { name: "Canary", hex: "#FFEF00" },
  { name: "Carmine", hex: "#960018" },
  { name: "Verdigris", hex: "#43B3AE" },
]

const BY_NAME = new Map(PET_AVATAR_PRESETS.map((preset) => [preset.name.toLowerCase(), preset]))

export interface PetColorMatch {
  readonly hex: string
  /** The preset's display name, or undefined when the text was not a preset name. */
  readonly name: string | undefined
}

/** Resolves a preset name (case-insensitive) or any `#rrggbb` hex, for the `/pet-colour` argument form. */
export function resolvePetColor(input: string): PetColorMatch | undefined {
  const text = input.trim().toLowerCase()
  if (!text) return undefined
  if (text === "default" || text === "brand" || text === "reset") return { hex: "", name: "Default green" }
  const preset = BY_NAME.get(text)
  if (preset) return { hex: preset.hex, name: preset.name }
  return /^#?[0-9a-f]{6}$/.test(text) ? { hex: `#${text.replace(/^#/, "")}`, name: undefined } : undefined
}


