import { Jepa } from "@opencode/schema/jepa"
import { canDispatch } from "./jepa-adapters"

export type Device = Jepa.Device

/** One enabled device plus its last safely-read value (GPIO pins only, for now). */
export type SensorReading = { readonly device: Device; readonly value?: string }

/** Summarize enabled sensors for the policy prompt / heuristic fallback. */
export function senseSummary(readings: readonly SensorReading[]): string {
  if (readings.length === 0) return "no enabled sensors"
  return readings
    .map(({ device, value }) => `${device.name} (${device.id})${value !== undefined ? ` = ${value}` : ": present, no reader"}`)
    .join("; ")
}

/**
 * TEST-only fallback policy used when no local model is configured yet.
 * It never produces a REAL action: REAL mode requires a configured local
 * provider/model, so this only demonstrates the sense → predict flow.
 */
export function heuristicPrediction(
  readings: readonly SensorReading[],
  actuators: readonly Device[],
  enabled: Readonly<Record<string, boolean>>,
): Jepa.Action | undefined {
  const hot = readings.find(({ value }) => value === "1")
  const target = actuators.find((device) => enabled[device.id])
  if (!hot || !target) return undefined
  return {
    id: `jepa_${Date.now().toString(36)}`,
    time: Date.now(),
    kind: "predict",
    deviceID: target.id,
    text: `heuristic: ${hot.device.name} is high — predict toggle ${target.name}`,
    mode: "test",
    applied: false,
    confidence: 0.4,
  }
}

/** OpenAI-compatible base URL for a known local runtime; undefined for unknown providers. */
export function defaultBaseURL(providerID: string): string | undefined {
  switch (providerID) {
    case "yodia-smart-router":
      return "http://127.0.0.1:18765/v1"
    case "ollama":
      return "http://127.0.0.1:11434/v1"
    case "lmstudio":
      return "http://127.0.0.1:1234/v1"
    case "llamacpp":
    case "llama.cpp":
      return "http://127.0.0.1:8080/v1"
    case "vllm":
      return "http://127.0.0.1:8000/v1"
    default:
      return undefined
  }
}

export interface ModelAction {
  readonly action: string
  readonly deviceID: string
  readonly value?: string
  readonly confidence?: number
  readonly reason?: string
}

/** Extract and validate a JSON action from model text; undefined on anything malformed. */
export function parseModelAction(text: string): ModelAction | undefined {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end <= start) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== "object") return undefined
  const record = parsed as Record<string, unknown>
  if (typeof record.action !== "string" || !record.action.trim()) return undefined
  if (typeof record.deviceID !== "string" || !record.deviceID.trim()) return undefined
  const confidence = typeof record.confidence === "number" ? record.confidence : undefined
  if (confidence !== undefined && (confidence < 0 || confidence > 1)) return undefined
  return {
    action: record.action.trim(),
    deviceID: record.deviceID.trim(),
    ...(typeof record.value === "string" ? { value: record.value } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(typeof record.reason === "string" ? { reason: record.reason } : {}),
  }
}

/**
 * Why an action may not run, or undefined when it may. REAL dispatch is
 * stricter than TEST prediction: GPIO actions need an explicit 0/1 value and
 * a stated confidence must clear 0.5, so a low-confidence guess never reaches
 * hardware. Only sources with an honest adapter (gpio, serial, i2c-with-tools)
 * can be dispatched; cameras, generic USB and input devices stay discovery-only.
 */
export function validateAction(
  action: ModelAction,
  devices: readonly Device[],
  enabled: Readonly<Record<string, boolean>>,
  mode: "test" | "real" = "test",
  hasAdapter: (device: Device) => boolean = canDispatch,
): string | undefined {
  const device = devices.find((item) => item.id === action.deviceID)
  if (!device) return `unknown device ${action.deviceID}`
  if (!enabled[device.id]) return `${device.name} is disabled`
  if (mode === "real") {
    if (device.kind !== "actuator" && device.source !== "i2c" && device.source !== "serial")
      return `${device.name} is a ${device.kind}, not an actuator`
    if (!hasAdapter(device)) return `no safe dispatch adapter for ${device.source} devices`
    if (device.source === "gpio" && action.value !== "0" && action.value !== "1")
      return "REAL GPIO actions need an explicit 0 or 1 value"
    if (device.source !== "gpio" && (action.value === undefined || action.value === ""))
      return "REAL actions need an explicit value"
    if (action.confidence !== undefined && action.confidence < 0.5)
      return `confidence ${action.confidence} is below the 0.5 REAL threshold`
  }
  return undefined
}

export function actionToJepa(action: ModelAction, mode: "test" | "real", applied: boolean): Jepa.Action {
  return {
    id: `jepa_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    time: Date.now(),
    kind: mode === "real" ? "act" : "predict",
    deviceID: action.deviceID,
    text: `${action.action}${action.value !== undefined ? ` -> ${action.value}` : ""}${action.reason ? ` (${action.reason})` : ""}`,
    mode,
    applied,
    ...(action.confidence !== undefined ? { confidence: action.confidence } : {}),
  }
}
