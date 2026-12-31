import { expect, test } from "bun:test"
import { commandScore, orderCommands } from "../../src/prompt/command-frecency"

test("command frecency floats used commands and keeps ties stable", () => {
  const items = [{ command: "a" }, { command: "b" }, { command: "c" }]
  expect(orderCommands(items, { b: 2 })).toEqual([{ command: "b" }, { command: "a" }, { command: "c" }])
  expect(orderCommands(items, {})).toEqual(items)
  expect(commandScore("b", { b: 999 })).toBe(20)
  expect(commandScore("x", {})).toBe(0)
})
