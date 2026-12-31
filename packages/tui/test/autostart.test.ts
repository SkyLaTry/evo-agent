import { expect, test } from "bun:test"
import { autostartFile, autostartUnit, setAutostart } from "../src/util/autostart"

test("autostart unit runs the installed binary as the background service", () => {
  const unit = autostartUnit("/home/me/.local/lib/evo/bin/evo")
  expect(unit).toContain("ExecStart=/home/me/.local/lib/evo/bin/evo serve --service")
  expect(unit).toContain("WantedBy=default.target")
  expect(unit).toContain("Restart=on-failure")
})

test("autostart unit quotes a path with spaces", () => {
  expect(autostartUnit("/tmp/my apps/evo")).toContain('ExecStart="/tmp/my apps/evo" serve --service')
})

test("autostart file lives in the systemd user directory", () => {
  expect(autostartFile("/home/me")).toBe("/home/me/.config/systemd/user/evo.service")
})

test("autostart is refused where there is no systemd user session", async () => {
  await expect(setAutostart(true, { platform: "darwin" })).rejects.toThrow("Linux with systemd")
})
