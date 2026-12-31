import { closeSync, constants, openSync, readSync, writeSync } from "node:fs"
import type { Device } from "./jepa-discover"

/**
 * Per-source sensing and actuation adapters. Only sources with a real,
 * honest interface get one:
 *
 * - gpio: sysfs `value` read/write.
 * - serial (ttyUSB/ttyACM): raw byte read/write over the char device
 *   (non-blocking read returns undefined when no data is pending; a write
 *   needs the baud rate configured elsewhere, e.g. stty or ModemManager).
 * - input (evdev): parsed `input_event` values, non-blocking.
 * - i2c: delegated to i2c-tools (`i2cget`/`i2cset`) when installed; the
 *   bus number and address come from the device's details, never guessed.
 * - camera / usb / i2c-without-tools: discovered and enableable, but no
 *   adapter — reading or writing them would be a guess, so they report
 *   "no adapter" instead of faking a value.
 */

export function readSensor(device: Device): string | undefined {
  switch (device.source) {
    case "gpio":
      return readFile(device.path)
    case "input":
      return readEvdev(device.path)
    case "serial":
      return readCharDevice(device.path)
    case "i2c":
      return readI2c(device)
    default:
      return undefined
  }
}

/** Write an actuator value; returns an error message when no honest adapter exists. */
export function writeActuator(device: Device, value: string): string | undefined {
  switch (device.source) {
    case "gpio":
      return writeFile(device.path, value)
    case "serial":
      return writeCharDevice(device.path, value)
    case "i2c":
      return writeI2c(device, value)
    default:
      return `no dispatch adapter for ${device.source} devices`
  }
}

/** Read a value back after a write, so REAL can verify it landed. */
export function verifyActuator(device: Device, value: string): boolean | undefined {
  if (device.source !== "gpio") return undefined
  return readFile(device.path) === value
}

/** Whether this device's source has an honest write adapter on this host. */
export function canDispatch(device: Device): boolean {
  switch (device.source) {
    case "gpio":
    case "serial":
      return true
    case "i2c":
      return Bun.which("i2cset") !== undefined && device.details?.address !== undefined
    default:
      return false
  }
}

function readFile(path: string): string | undefined {
  try {
    const fd = openSync(path, openFlags())
    try {
      const buffer = Buffer.alloc(64)
      const read = readSync(fd, buffer, 0, buffer.length, null)
      return read > 0 ? buffer.toString("utf8", 0, read).trim() : undefined
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

/**
 * Parse the last `input_event` value from a raw evdev read buffer.
 * On 64-bit Linux the struct is 24 bytes: sec(8) usec(8) type(2) code(2) value(4).
 */
export function parseEvdevValues(buffer: Buffer): string[] {
  const values: string[] = []
  const stride = 24
  for (let offset = 0; offset + stride <= buffer.length; offset += stride) {
    const type = buffer.readUInt16LE(offset + 16)
    const code = buffer.readUInt16LE(offset + 18)
    const value = buffer.readInt32LE(offset + 20)
    if (type === 0 || type === 1) values.push(`${code}=${value}`)
  }
  return values
}

function readEvdev(path: string): string | undefined {
  try {
    // Non-blocking: an idle evdev device would otherwise hang the render thread.
    const fd = openSync(path, openFlags())
    try {
      const buffer = Buffer.alloc(24 * 64)
      const read = readSync(fd, buffer, 0, buffer.length, null)
      if (read <= 0) return undefined
      const values = parseEvdevValues(buffer.subarray(0, read))
      return values.length > 0 ? values.join(",") : undefined
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

function readCharDevice(path: string): string | undefined {
  try {
    const fd = openSync(path, openFlags())
    try {
      const buffer = Buffer.alloc(256)
      const read = readSync(fd, buffer, 0, buffer.length, null)
      return read > 0 ? buffer.toString("utf8", 0, read) : undefined
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

function writeCharDevice(path: string, value: string): string | undefined {
  try {
    const fd = openSync(path, writeFlags())
    try {
      writeSync(fd, value)
      return undefined
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function writeFile(path: string, value: string): string | undefined {
  try {
    const fd = openSync(path, "w")
    try {
      writeSync(fd, value)
      return undefined
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function openFlags(): number {
  return constants.O_RDONLY | constants.O_NONBLOCK
}

function writeFlags(): number {
  return constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOCTTY
}

/** i2c-tools delegate; bus and address come from discovery details, never guessed. */
function i2cArgs(device: Device, command: "get" | "set", value?: string): string[] | undefined {
  const bus = device.details?.bus ?? device.details?.adapter
  const address = device.details?.address
  if (!bus || !address) return undefined
  const binary = command === "get" ? "i2cget" : "i2cset"
  if (!Bun.which(binary)) return undefined
  return command === "get"
    ? [binary, "-y", bus, address, device.details?.command ?? "0x00"]
    : [binary, "-y", bus, address, device.details?.command ?? "0x00", value ?? "0x01"]
}

function readI2c(device: Device): string | undefined {
  const args = i2cArgs(device, "get")
  if (!args) return undefined
  const proc = Bun.spawnSync(args)
  return proc.exitCode === 0 ? proc.stdout.toString().trim() : undefined
}

function writeI2c(device: Device, value: string): string | undefined {
  const args = i2cArgs(device, "set", value)
  if (!args) return `i2c-tools not available or bus/address unknown for ${device.id}`
  const proc = Bun.spawnSync(args)
  return proc.exitCode === 0 ? undefined : proc.stderr.toString().trim() || `i2cset failed`
}
