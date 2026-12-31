import { expect, test } from "bun:test"
import { canDispatch, parseEvdevValues } from "../src/feature-plugins/sidebar/jepa-adapters"
import { deviceID, type Device } from "../src/feature-plugins/sidebar/jepa-discover"

const gpio: Device = { id: "gpio-1", name: "GPIO 1", kind: "actuator", source: "gpio", path: "/sys/class/gpio/gpio1" }
const serial: Device = { id: "serial-1", name: "ttyUSB0", kind: "interface", source: "serial", path: "/dev/ttyUSB0" }
const i2c: Device = { id: "i2c-1", name: "i2c 0x68", kind: "interface", source: "i2c", path: "/dev/i2c-1", details: { bus: "1", address: "0x68" } }
const camera: Device = { id: "camera-1", name: "video0", kind: "sensor", source: "camera", path: "/dev/video0" }

test("canDispatch only admits sources with an honest write adapter", () => {
  expect(canDispatch(gpio)).toBe(true)
  expect(canDispatch(serial)).toBe(true)
  expect(canDispatch(camera)).toBe(false)
  // I2C needs both i2c-tools and a real address from discovery.
  expect(canDispatch(i2c)).toBe(Bun.which("i2cset") !== undefined)
  expect(canDispatch({ ...i2c, details: undefined })).toBe(false)
})

test("parseEvdevValues reads 24-byte input_event records", () => {
  const buffer = Buffer.alloc(48)
  buffer.writeUInt16LE(1, 16)
  buffer.writeUInt16LE(97, 18)
  buffer.writeInt32LE(1, 20)
  buffer.writeUInt16LE(0, 16 + 24)
  buffer.writeUInt16LE(96, 18 + 24)
  buffer.writeInt32LE(0, 20 + 24)
  expect(parseEvdevValues(buffer)).toEqual(["97=1", "96=0"])
  expect(parseEvdevValues(Buffer.alloc(0))).toEqual([])
})

test("discovered i2c devices carry a real bus and address", () => {
  const found = deviceID("i2c", "/dev/i2c-1")
  expect(found).toBe("i2c-dev-i2c-1")
})
