import { expect, test } from "bun:test"
import { Jepa } from "@opencode/schema/jepa"
import {
  actionToJepa,
  defaultBaseURL,
  heuristicPrediction,
  parseModelAction,
  senseSummary,
  validateAction,
} from "../src/feature-plugins/sidebar/jepa-policy"
import { deviceID } from "../src/feature-plugins/sidebar/jepa-discover"

const sensor: Jepa.Device = {
  id: "gpio-sys-class-gpio-gpio17",
  name: "GPIO 17",
  kind: "sensor",
  source: "gpio",
  path: "/sys/class/gpio/gpio17",
}
const actuator: Jepa.Device = {
  id: "gpio-sys-class-gpio-gpio27",
  name: "GPIO 27",
  kind: "actuator",
  source: "gpio",
  path: "/sys/class/gpio/gpio27",
}
const serial: Jepa.Device = {
  id: "serial-dev-ttyusb0",
  name: "ttyUSB0",
  kind: "interface",
  source: "serial",
  path: "/dev/ttyUSB0",
}

test("senseSummary reports values and present-only devices", () => {
  expect(senseSummary([{ device: sensor, value: "1" }])).toBe("GPIO 17 (gpio-sys-class-gpio-gpio17) = 1")
  expect(senseSummary([{ device: serial }])).toContain("present, no reader")
  expect(senseSummary([])).toBe("no enabled sensors")
})

test("heuristicPrediction is TEST-only and needs a hot sensor plus an enabled actuator", () => {
  expect(heuristicPrediction([{ device: sensor, value: "1" }], [actuator], { [actuator.id]: true })?.mode).toBe("test")
  expect(heuristicPrediction([{ device: sensor, value: "0" }], [actuator], { [actuator.id]: true })).toBeUndefined()
  expect(heuristicPrediction([{ device: sensor, value: "1" }], [actuator], {})).toBeUndefined()
})

test("parseModelAction extracts JSON and rejects malformed actions", () => {
  expect(parseModelAction('{"action":"set","deviceID":"gpio-sys-class-gpio-gpio27","value":"1","confidence":0.9}')).toEqual({
    action: "set",
    deviceID: "gpio-sys-class-gpio-gpio27",
    value: "1",
    confidence: 0.9,
  })
  expect(parseModelAction("no json here")).toBeUndefined()
  expect(parseModelAction('{"action":"set"}')).toBeUndefined()
  expect(parseModelAction('{"action":"set","deviceID":"x","confidence":2}')).toBeUndefined()
})

test("validateAction blocks non-actuators, disabled devices, and adapters that do not exist", () => {
  const devices = [sensor, actuator, serial]
  expect(validateAction({ action: "set", deviceID: sensor.id }, devices, { [sensor.id]: true })).toBeUndefined()
  expect(validateAction({ action: "set", deviceID: actuator.id }, devices, {})).toContain("disabled")
  expect(validateAction({ action: "set", deviceID: "missing" }, devices, {})).toContain("unknown device")
  expect(validateAction({ action: "set", deviceID: actuator.id }, devices, { [actuator.id]: true })).toBeUndefined()
  // REAL refuses sources without an honest adapter, whatever their kind.
  expect(validateAction({ action: "set", deviceID: actuator.id, value: "1" }, devices, { [actuator.id]: true }, "real")).toBeUndefined()
  const camera: Jepa.Device = { id: "camera-1", name: "video0", kind: "actuator", source: "camera", path: "/dev/video0" }
  expect(
    validateAction({ action: "set", deviceID: camera.id }, [camera], { [camera.id]: true }, "real"),
  ).toContain("no safe dispatch adapter")
  // Serial is dispatchable, so REAL accepts it once a value is present.
  expect(validateAction({ action: "set", deviceID: serial.id, value: "x" }, devices, { [serial.id]: true }, "real")).toBeUndefined()
})

test("validateAction gates REAL on an explicit 0/1 value and the confidence floor", () => {
  const devices = [actuator]
  const enabled = { [actuator.id]: true }
  expect(validateAction({ action: "set", deviceID: actuator.id, value: "1" }, devices, enabled, "real")).toBeUndefined()
  expect(validateAction({ action: "set", deviceID: actuator.id, value: "on" }, devices, enabled, "real")).toContain("0 or 1")
  expect(validateAction({ action: "set", deviceID: actuator.id }, devices, enabled, "real")).toContain("0 or 1")
  expect(
    validateAction({ action: "set", deviceID: actuator.id, value: "1", confidence: 0.2 }, devices, enabled, "real"),
  ).toContain("0.5")
  // TEST stays permissive: it only predicts and logs.
  expect(validateAction({ action: "set", deviceID: actuator.id, value: "on", confidence: 0.1 }, devices, enabled)).toBeUndefined()
})

test("actionToJepa marks test predictions unapplied and real actions as acts", () => {
  expect(actionToJepa({ action: "set", deviceID: actuator.id, value: "1" }, "test", false)).toMatchObject({
    kind: "predict",
    mode: "test",
    applied: false,
  })
  expect(actionToJepa({ action: "set", deviceID: actuator.id, value: "1" }, "real", true).kind).toBe("act")
})

test("defaultBaseURL only knows local runtimes", () => {
  expect(defaultBaseURL("ollama")).toBe("http://127.0.0.1:11434/v1")
  expect(defaultBaseURL("lmstudio")).toBe("http://127.0.0.1:1234/v1")
  expect(defaultBaseURL("openai")).toBeUndefined()
})

test("deviceID is stable and path-scoped", () => {
  expect(deviceID("serial", "/dev/ttyUSB0")).toBe("serial-dev-ttyusb0")
  expect(deviceID("gpio", "/sys/class/gpio/gpio17")).toBe("gpio-sys-class-gpio-gpio17")
})

test("schema modeOf defaults unknown values to off", () => {
  expect(Jepa.modeOf("test")).toBe("test")
  expect(Jepa.modeOf("real")).toBe("real")
  expect(Jepa.modeOf("bogus")).toBe("off")
  expect(Jepa.modeOf(undefined)).toBe("off")
})
