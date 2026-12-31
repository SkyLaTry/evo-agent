import { expect, test } from "bun:test"
import { discoverDevices, discoverDevicesAsync } from "../../src/feature-plugins/sidebar/jepa-discover"

test("async discovery returns the same devices in the same order as sync", async () => {
  const sync = discoverDevices()
  const asyncResult = await discoverDevicesAsync()
  expect(asyncResult.map((device) => device.id)).toEqual(sync.map((device) => device.id))
})
