import { expect, test } from "bun:test"
import {
  detectLinuxPackageManager,
  detectPackageManager,
  installPlan,
  parseOsRelease,
  sourceBuildPlan,
  toolchainAvailable,
  type PackageManager,
} from "../src/call/deps"

const release = (text: string) => text

const hasNone = () => false
const hasOnly = (...names: string[]) => (name: string) => names.includes(name)

test("parseOsRelease reads ID and ID_LIKE", () => {
  expect(parseOsRelease(release("ID=arch\nID_LIKE=\n"))).toEqual({ id: "arch", idLike: [] })
  expect(parseOsRelease(release('ID=ubuntu\nID_LIKE="debian"\n'))).toEqual({ id: "ubuntu", idLike: ["debian"] })
  expect(parseOsRelease(release("garbage\n"))).toEqual({ id: "", idLike: [] })
})

test("detectLinuxPackageManager picks the family's package manager", () => {
  expect(detectLinuxPackageManager(release("ID=arch\nID_LIKE=\n"), hasNone).id).toBe("pacman")
  expect(detectLinuxPackageManager(release("ID=garuda\nID_LIKE=arch\n"), hasNone).id).toBe("pacman")
  expect(detectLinuxPackageManager(release("ID=ubuntu\nID_LIKE=debian\n"), hasNone).id).toBe("apt")
  expect(detectLinuxPackageManager(release("ID=fedora\nID_LIKE=rhel\n"), hasNone).id).toBe("dnf")
  expect(detectLinuxPackageManager(release("ID=opensuse-tumbleweed\nID_LIKE=suse\n"), hasNone).id).toBe("zypper")
  expect(detectLinuxPackageManager(release("ID=alpine\n"), hasNone).id).toBe("apk")
  expect(detectLinuxPackageManager(release("ID=void\n"), hasNone).id).toBe("xbps")
})

test("Arch detection surfaces an AUR helper for whisper-cpp", () => {
  const withYay = detectLinuxPackageManager(release("ID=arch\n"), hasOnly("yay", "paru"))
  expect(withYay.id).toBe("pacman")
  expect(withYay.aurHelper).toBe("yay")
  const withParu = detectLinuxPackageManager(release("ID=arch\n"), hasOnly("paru"))
  expect(withParu.aurHelper).toBe("paru")
  expect(detectLinuxPackageManager(release("ID=arch\n"), hasNone).aurHelper).toBeUndefined()
})

test("detectPackageManager prefers user-level managers off Windows and macOS", () => {
  expect(detectPackageManager("darwin", "", hasOnly("brew", "port")).id).toBe("brew")
  expect(detectPackageManager("darwin", "", hasOnly("port")).id).toBe("port")
  expect(detectPackageManager("darwin", "", hasNone).id).toBe("source")
  expect(detectPackageManager("win32", "", hasOnly("scoop", "winget", "choco")).id).toBe("scoop")
  expect(detectPackageManager("win32", "", hasOnly("winget", "choco")).id).toBe("winget")
  expect(detectPackageManager("win32", "", hasOnly("choco")).id).toBe("choco")
  expect(detectPackageManager("win32", "", hasNone).id).toBe("source")
})

test("installPlan builds the right command per package manager and privilege", () => {
  const pacman: PackageManager = { id: "pacman", label: "pacman", privileged: true }
  const aur: PackageManager = { id: "pacman", label: "pacman", privileged: true, aurHelper: "yay" }
  expect(installPlan(pacman, "ffmpeg")).toEqual({ command: "sudo pacman -S --needed ffmpeg", privileged: true })
  expect(installPlan(pacman, "whisper")).toBeUndefined()
  expect(installPlan(aur, "whisper")?.command).toBe("yay -S --needed whisper-cpp")
  expect(installPlan({ id: "apt", label: "apt", privileged: true }, "ffmpeg")?.command).toBe(
    "sudo apt-get update && sudo apt-get install -y ffmpeg",
  )
  expect(installPlan({ id: "brew", label: "Homebrew", privileged: false }, "whisper")?.command).toBe("brew install whisper-cpp")
  expect(installPlan({ id: "winget", label: "winget", privileged: false }, "ffmpeg")?.command).toContain("Gyan.FFmpeg")
  expect(installPlan({ id: "scoop", label: "scoop", privileged: false }, "whisper")?.privileged).toBe(false)
  expect(installPlan({ id: "choco", label: "Chocolatey", privileged: true }, "ffmpeg")?.privileged).toBe(true)
  expect(installPlan({ id: "source", label: "source", privileged: false }, "ffmpeg")).toBeUndefined()
})

test("sourceBuildPlan only offers a build when the toolchain exists", () => {
  expect(sourceBuildPlan(toolchainAvailable(hasNone))).toBeUndefined()
  expect(sourceBuildPlan(toolchainAvailable(hasOnly("git", "cmake")))).toBeUndefined()
  const plan = sourceBuildPlan(toolchainAvailable(hasOnly("git", "cmake", "cc")))
  expect(plan?.privileged).toBe(false)
  expect(plan?.command).toContain("whisper.cpp")
  expect(plan?.command).toContain(".local/bin/whisper-cli")
})