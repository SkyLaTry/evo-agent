import { readdirSync, readFileSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { Jepa } from "@opencode/schema/jepa"

export type Device = Jepa.Device

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").trim()
  } catch {
    return undefined
  }
}

function listEntries(directory: string): string[] {
  try {
    return readdirSync(directory)
  } catch {
    return []
  }
}

/** Stable discovery id from a host path, e.g. `/dev/ttyUSB0` -> `serial-dev-ttyusb0`. */
export function deviceID(source: Jepa.DeviceSource, path: string) {
  return `${source}-${path.replace(/^\//, "").replaceAll("/", "-").toLowerCase()}`
}

function gpioDevices(): Device[] {
  return listEntries("/sys/class/gpio").flatMap((entry) => {
    const match = /^gpio(\d+)$/.exec(entry)
    if (!match) return []
    const path = `/sys/class/gpio/${entry}`
    const direction = readText(`${path}/direction`)
    const value = readText(`${path}/value`)
    // Only an explicit output direction is an actuator: an unreadable or
    // input pin must never be classified as writable hardware.
    const kind: Device["kind"] = direction === "out" ? "actuator" : "sensor"
    return [
      {
        id: deviceID("gpio", path),
        name: `GPIO ${match[1]}`,
        kind,
        source: "gpio" as const,
        path,
        details: {
          ...(direction ? { direction } : {}),
          ...(value !== undefined ? { value } : {}),
        },
      },
    ]
  })
}

function serialDevices(): Device[] {
  return listEntries("/dev")
    .filter((entry) => /^tty(USB|ACM)\d+$/.test(entry))
    .map((entry) => ({
      id: deviceID("serial", `/dev/${entry}`),
      name: entry,
      kind: "interface" as const,
      source: "serial" as const,
      path: `/dev/${entry}`,
      details: { note: "serial bus: may carry sensors and actuators" },
    }))
}

function cameraDevices(): Device[] {
  return listEntries("/dev")
    .filter((entry) => /^video\d+$/.test(entry))
    .map((entry) => ({
      id: deviceID("camera", `/dev/${entry}`),
      name: entry,
      kind: "sensor" as const,
      source: "camera" as const,
      path: `/dev/${entry}`,
      details: { type: "video capture" },
    }))
}

function inputDevices(): Device[] {
  return listEntries("/dev/input")
    .filter((entry) => /^event\d+$/.test(entry))
    .map((entry) => ({
      id: deviceID("input", `/dev/input/${entry}`),
      name: entry,
      kind: "sensor" as const,
      source: "input" as const,
      path: `/dev/input/${entry}`,
      details: { type: "input device" },
    }))
}

function i2cDevices(): Device[] {
  // /sys/bus/i2c/devices exposes "<bus>-<address>" entries; the address is
  // real, never guessed. The register command stays unknown (details.command),
  // so reads default to 0x00 and the dialog says so.
  return listEntries("/sys/bus/i2c/devices").flatMap((entry) => {
    const match = /^(\d+)-([0-9a-f]{4})$/.exec(entry)
    if (!match) return []
    const bus = match[1]
    const address = `0x${match[2]}`
    const name = readText(`/sys/bus/i2c/devices/${entry}/name`)
    return [
      {
        // The address is part of the id: one bus carries many adapters.
        id: deviceID("i2c", `/dev/i2c-${bus}@${address}`),
        name: name ?? `i2c-${bus} ${address}`,
        kind: "interface" as const,
        source: "i2c" as const,
        path: `/dev/i2c-${bus}`,
        details: { bus, address, command: "0x00" },
      },
    ]
  })
}

function usbDevices(): Device[] {
  return listEntries("/sys/bus/usb/devices").flatMap((entry) => {
    if (!/^\d+-\d+(\.\d+)*$/.test(entry)) return []
    const base = `/sys/bus/usb/devices/${entry}`
    const vendor = readText(`${base}/idVendor`)
    const product = readText(`${base}/idProduct`)
    if (!vendor || !product) return []
    const name = readText(`${base}/product`) ?? readText(`${base}/manufacturer`)
    return [
      {
        id: deviceID("usb", base),
        name: name ? `${name} (${vendor}:${product})` : `USB ${vendor}:${product}`,
        kind: "interface" as const,
        source: "usb" as const,
        path: base,
        details: { vendor, product },
      },
    ]
  })
}

/**
 * Scan the host's dev/sysfs trees for JEPA-visible devices. Best-effort:
 * a missing or unreadable tree contributes nothing, never an error.
 * Positions are reported only when the host exposes them (none of these
 * sources do), so position stays absent rather than invented.
 */
export function discoverDevices(): Device[] {
  const devices = [
    ...gpioDevices(),
    ...serialDevices(),
    ...cameraDevices(),
    ...inputDevices(),
    ...i2cDevices(),
    ...usbDevices(),
  ]
  const kindOrder: Record<Device["kind"], number> = { sensor: 0, actuator: 1, interface: 2 }
  return devices.sort(
    (a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.name.localeCompare(b.name),
  )
}

async function readTextAsync(path: string): Promise<string | undefined> {
  try {
    return (await readFile(path, "utf8")).trim()
  } catch {
    return undefined
  }
}

async function listEntriesAsync(directory: string): Promise<string[]> {
  try {
    return await readdir(directory)
  } catch {
    return []
  }
}

async function gpioDevicesAsync(): Promise<Device[]> {
  const entries = await listEntriesAsync("/sys/class/gpio")
  const devices = await Promise.all(
    entries.map(async (entry) => {
      const match = /^gpio(\d+)$/.exec(entry)
      if (!match) return []
      const path = `/sys/class/gpio/${entry}`
      const direction = await readTextAsync(`${path}/direction`)
      const value = await readTextAsync(`${path}/value`)
      const kind: Device["kind"] = direction === "out" ? "actuator" : "sensor"
      return [
        {
          id: deviceID("gpio", path),
          name: `GPIO ${match[1]}`,
          kind,
          source: "gpio" as const,
          path,
          details: {
            ...(direction ? { direction } : {}),
            ...(value !== undefined ? { value } : {}),
          },
        },
      ]
    }),
  )
  return devices.flat()
}

async function i2cDevicesAsync(): Promise<Device[]> {
  const entries = await listEntriesAsync("/sys/bus/i2c/devices")
  const devices = await Promise.all(
    entries.map(async (entry) => {
      const match = /^(\d+)-([0-9a-f]{4})$/.exec(entry)
      if (!match) return []
      const bus = match[1]
      const address = `0x${match[2]}`
      const name = await readTextAsync(`/sys/bus/i2c/devices/${entry}/name`)
      return [
        {
          id: deviceID("i2c", `/dev/i2c-${bus}@${address}`),
          name: name ?? `i2c-${bus} ${address}`,
          kind: "interface" as const,
          source: "i2c" as const,
          path: `/dev/i2c-${bus}`,
          details: { bus, address, command: "0x00" },
        },
      ]
    }),
  )
  return devices.flat()
}

async function usbDevicesAsync(): Promise<Device[]> {
  const entries = await listEntriesAsync("/sys/bus/usb/devices")
  const devices = await Promise.all(
    entries.filter((entry) => /^\d+-\d+(\.\d+)*$/.test(entry)).map(async (entry) => {
      const base = `/sys/bus/usb/devices/${entry}`
      const vendor = await readTextAsync(`${base}/idVendor`)
      const product = await readTextAsync(`${base}/idProduct`)
      if (!vendor || !product) return []
      const name = (await readTextAsync(`${base}/product`)) ?? (await readTextAsync(`${base}/manufacturer`))
      return [
        {
          id: deviceID("usb", base),
          name: name ? `${name} (${vendor}:${product})` : `USB ${vendor}:${product}`,
          kind: "interface" as const,
          source: "usb" as const,
          path: base,
          details: { vendor, product },
        },
      ]
    }),
  )
  return devices.flat()
}

/**
 * Totally non-blocking counterpart of {@link discoverDevices} for the
 * sidebar's periodic refresh: the synchronous scan's sysfs reads can stall
 * the input thread for hundreds of milliseconds on busy hosts, which is
 * exactly when typing into the composer feels frozen. Same results, same
 * sort, awaited I/O only.
 */
export async function discoverDevicesAsync(): Promise<Device[]> {
  const [gpio, serial, camera, input, i2c, usb] = await Promise.all([
    gpioDevicesAsync(),
    listEntriesAsync("/dev").then((entries) =>
      entries
        .filter((entry) => /^tty(USB|ACM)\d+$/.test(entry))
        .map((entry) => ({
          id: deviceID("serial", `/dev/${entry}`),
          name: entry,
          kind: "interface" as const,
          source: "serial" as const,
          path: `/dev/${entry}`,
          details: { note: "serial bus: may carry sensors and actuators" },
        })),
    ),
    listEntriesAsync("/dev").then((entries) =>
      entries
        .filter((entry) => /^video\d+$/.test(entry))
        .map((entry) => ({
          id: deviceID("camera", `/dev/${entry}`),
          name: entry,
          kind: "sensor" as const,
          source: "camera" as const,
          path: `/dev/${entry}`,
          details: { type: "video capture" },
        })),
    ),
    listEntriesAsync("/dev/input").then((entries) =>
      entries
        .filter((entry) => /^event\d+$/.test(entry))
        .map((entry) => ({
          id: deviceID("input", `/dev/input/${entry}`),
          name: entry,
          kind: "sensor" as const,
          source: "input" as const,
          path: `/dev/input/${entry}`,
          details: { type: "input device" },
        })),
    ),
    i2cDevicesAsync(),
    usbDevicesAsync(),
  ])
  const devices = [...gpio, ...serial, ...camera, ...input, ...i2c, ...usb]
  const kindOrder: Record<Device["kind"], number> = { sensor: 0, actuator: 1, interface: 2 }
  return devices.sort(
    (a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.name.localeCompare(b.name),
  )
}


