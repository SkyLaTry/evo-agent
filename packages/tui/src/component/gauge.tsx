import type { RGBA } from "@opentui/core"

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉", "█"] as const
const EMPTY = "░"

export type GaugeLevel = "healthy" | "elevated" | "high" | "critical"
export type GaugeColors = { healthy: RGBA; elevated: RGBA; high: RGBA; critical: RGBA }

/** Context gauge alert thresholds: 50% / 80% / 95%. */
export function gaugeLevel(percent: number): GaugeLevel {
  if (percent >= 95) return "critical"
  if (percent >= 80) return "high"
  if (percent >= 50) return "elevated"
  return "healthy"
}

/** Pick the threshold color for a percentage. */
export function gaugeColor(percent: number, colors: GaugeColors) {
  const level = gaugeLevel(percent)
  if (level === "critical") return colors.critical
  if (level === "high") return colors.high
  if (level === "elevated") return colors.elevated
  return colors.healthy
}

/**
 * Split a 0–100 percentage into the filled prefix (using 1/8 block sub-cells)
 * and the empty remainder so callers can color both halves separately.
 */
export function gaugeParts(percent: number, width = 20) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const cells = (clamped / 100) * width
  const full = Math.floor(cells)
  const fraction = cells - full
  const partial = fraction > 0 && full < width ? Math.max(1, Math.min(8, Math.round(fraction * 8))) : 0
  const on = "█".repeat(Math.min(full, width)) + (partial ? EIGHTHS[partial] : "")
  const used = Array.from(on).length
  return { on, off: EMPTY.repeat(Math.max(0, width - used)) }
}

export function Gauge(props: { percent: number; width?: number; filled: RGBA; empty: RGBA }) {
  const parts = () => gaugeParts(props.percent, props.width ?? 20)
  return (
    <text wrapMode="none">
      <span style={{ fg: props.filled }}>{parts().on}</span>
      <span style={{ fg: props.empty }}>{parts().off}</span>
    </text>
  )
}
