import { Plugin } from "@opencode/plugin/tui"
import { RGBA } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useConfig } from "../../config"
import { t } from "../../i18n"
import { useThemes } from "../../context/theme"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { onSpeakingSessionChange, speakingSessionID } from "../../voice"
import { SidebarHeading } from "./section"

/** The pet needs the footer area plus a usable scroll viewport; below this terminal height it stays hidden. */
export const PET_MIN_HEIGHT = 33
/**
 * Home has no session sidebar and no scroll viewport to protect — the home
 * layout's flexGrow spacers absorb the pet's rows — so the home-footer pet
 * appears at the smallest height that still fits the composer plus the pet
 * block (24-row terminals are common; only truly tiny windows skip it).
 */
export const HOME_PET_MIN_HEIGHT = 22

/** The pet's signature green, independent of the wordmark brand (the original YODIA pet's `#50FA7B` family). */
const PET_GREEN = { dark: "#4ade80", light: "#15803d" }

export type PetState = "idle" | "working" | "waiting" | "speaking"

/**
 * The sidebar companion: the TUI welcome pet from the author's YODIA project
 * (`yodia_old_dev/yodia/src/tui/components/session-welcome-panel.ts`), ported
 * from the welcome panel to the session sidebar's empty footer rail. Same
 * quadrant-block glyph, hand-authored mirrored facing, per-glyph breathing
 * shade with an edge vignette, episodic dwell/move idle loops, a busy wobble
 * with occasional side-to-side walk episodes while work runs, ear rows that
 * trail opposite the walk direction, Tamagotchi-style emote bubbles over the
 * head, a night-sleep presentation while idle late at night, an ear
 * twitch while waiting, and a speaking presentation (soft chatter-bob,
 * steady 🔊 bubble, "speaking…" line) while TTS reads the session's reply
 * aloud. Tint follows the pet green per colour
 * mode (the original's default `#50FA7B` family); a waiting pet takes the
 * theme's warning colour. Statuses keep the line honest: the pet only
 * claims to be working while the session actually is.
 *
 * Layout invariants: the art is normalized to one shared, content-centered
 * canvas in both facings, the status row AND the emote row are always
 * rendered (they fade to invisible instead of unmounting), and a blank row
 * above/below the art absorbs the vertical bob — so animation never moves
 * the pet or resizes its block.
 */

const PET_ROWS_SOURCE = [
  "            ▘      ▝     ",
  "           ▝▘    ▝▘▝    ",
  "           ▝▜▘ ▝▛▝      ",
  "           ▐▛██▜▌        ",
  "           ▝██████▘       ",
  "              ▘ ▘         ",
]

/** Same art flipped for horizontal facing; hand-authored, never string-reversed. */
const PET_ROWS_MIRRORED_SOURCE = [
  "        ▝       ▘         ",
  "       ▝ ▝▘   ▝▘         ",
  "         ▘▜▘ ▝▛          ",
  "           ▐▛██▜▌         ",
  "          ▝██████▘        ",
  "             ▘ ▘          ",
]

/**
 * Crop each facing to its content bounds and center both on one shared
 * canvas width, so the pet sits centered in both facings and switching
 * facing never shifts it sideways. The hand-authored rows were ragged
 * (24–26 wide) with the original's content ~2.5 columns right of center.
 * The canvas carries 3 columns of air on each side so the ±3 patrol
 * never clips the art.
 */
function normalizeArt(source: readonly string[]): string[] {
  const chars = source.map((row) => [...row])
  let first = Infinity
  let last = -1
  for (const row of chars) {
    row.forEach((char, index) => {
      if (char !== " ") {
        first = Math.min(first, index)
        last = Math.max(last, index)
      }
    })
  }
  return chars.map((row) => row.slice(first, last + 1).join("").padEnd(last - first + 1))
}

/**
 * Patrol range in columns (idle loop and working walk episodes) and the
 * canvas air on each side. Air is range + 1: the extra column absorbs the
 * ear-trail offset (ears point opposite the walk) at the turnarounds, so
 * the art AND the ears stay clip-free at every pose extreme. Raise
 * IDLE_RANGE and the air follows — the invariant is the pairing.
 */
const IDLE_RANGE = 4
const PET_AIR_COLUMNS = IDLE_RANGE + 1
const PET_CANVAS_WIDTH =
  Math.max(
    ...[normalizeArt(PET_ROWS_SOURCE), normalizeArt(PET_ROWS_MIRRORED_SOURCE)].map((rows) =>
      Math.max(...rows.map((row) => row.length)),
    ),
  ) +
  PET_AIR_COLUMNS * 2

function centerArt(rows: string[]): string[] {
  const left = Math.floor((PET_CANVAS_WIDTH - rows[0]!.length) / 2)
  return rows.map((row) => (" ".repeat(left) + row).padEnd(PET_CANVAS_WIDTH))
}

export const PET_ROWS = centerArt(normalizeArt(PET_ROWS_SOURCE))
export const PET_ROWS_MIRRORED = centerArt(normalizeArt(PET_ROWS_MIRRORED_SOURCE))

/** Greeting timeline for the idle status line: fade in, peak glow, fade out, then invisible (row stays reserved). */
const GREET_IN_MS = 1_200
const GREET_PEAK_MS = 1_000
const GREET_OUT_MS = 3_000

/** Phase a full idle loop spans 2π; segment lengths (sum 0.8, then rest) match the original. */
const IDLE_CYCLE_MS = 16_000
const BUSY_CYCLE_MS = 3_000
const TICK_MS = 40
const IDLE_DWELL_LEFT = 0.24
const IDLE_MOVE_RIGHT = 0.16
const IDLE_DWELL_RIGHT = 0.24
const IDLE_MOVE_LEFT = 0.16
const EDGE_SHADOW = 0.15
const BLINK_MS = 140
const BLINK_CYCLE_MS = 4_200
const HOP_CYCLE_MS = 9_000
const HOP_MS = 120

/** The two top art rows are the ears/antennae: they trail opposite the walk while moving. */
const EAR_ROWS = 2

/**
 * Working walk episodes: while a session runs, the pet occasionally breaks
 * from its sway into a side-to-side patrol — one round trip per period, with
 * the window's start hashed per period block (like petBlink) so episodes
 * land at varied offsets instead of ticking like a metronome.
 */
const WORK_EPISODE_PERIOD = Math.PI * 2 * 7
const WORK_EPISODE_WINDOW = 0.34
const EPISODE_DWELL_LEFT = 0.13
const EPISODE_MOVE_RIGHT = 0.37
const EPISODE_DWELL_RIGHT = 0.13
const EPISODE_MOVE_LEFT = 0.37

/** Waiting-state ear twitch: a brief flick every so often, direction alternating per period. */
const TWITCH_PERIOD_MS = 7_000
const TWITCH_MS = 180

/** Emote bubbles over the pet's head (Tamagotchi-style thought row). */
const EMOTE_PERIOD_MS = 9_000
const EMOTE_MS = 2_400
const SLEEP_EMOTE_PERIOD_MS = 5_000
const SLEEP_EMOTE_MS = 2_600

/** Night sleep: an idle pet dozes during these local hours (Tamagotchi bedtime). */
const PET_NIGHT_START_HOUR = 23
const PET_NIGHT_END_HOUR = 7

const BLACK = RGBA.fromInts(0, 0, 0)
const WHITE = RGBA.fromInts(255, 255, 255)

function mix(a: RGBA, b: RGBA, t: number) {
  const [ar, ag, ab] = a.toInts()
  const [br, bg, bb] = b.toInts()
  const u = Math.max(0, Math.min(1, t))
  return RGBA.fromInts(Math.round(ar + (br - ar) * u), Math.round(ag + (bg - ag) * u), Math.round(ab + (bb - ab) * u))
}

/** Smoothstep easing: slow at both ends, so moves glide instead of stepping. */
function ease(u: number) {
  const t = Math.max(0, Math.min(1, u))
  return t * t * (3 - 2 * t)
}

/** Idle cycle position in [0, 1), split into dwell / move segments. */
function idlePosition(phase: number) {
  const cycle = Math.PI * 2
  return (((phase % cycle) + cycle) % cycle) / cycle
}

/**
 * Working walk episode for a phase: the progress u ∈ [0,1) inside the
 * episode window, or null outside it. One round trip per period; the
 * window's start is hashed per period block (like petBlink) so episodes
 * land at varied offsets instead of ticking like a metronome.
 */
function workingEpisode(phase: number): number | null {
  const period = WORK_EPISODE_PERIOD
  const span = WORK_EPISODE_WINDOW * period
  const block = Math.floor(phase / period)
  const start = ((((block * 997) % 1000) + 1000) % 1000) / 1000 * (period - span)
  const local = ((phase % period) + period) % period
  const offset = local - start
  if (offset < 0 || offset >= span) return null
  return offset / span
}

/** One episode round trip: dwell-left, walk right, dwell-right, walk back. */
function episodePose(u: number) {
  if (u < EPISODE_DWELL_LEFT) return { mirror: false, pose: -IDLE_RANGE, earTrail: 0 }
  if (u < EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT) {
    const t = (u - EPISODE_DWELL_LEFT) / EPISODE_MOVE_RIGHT
    return { mirror: true, pose: -IDLE_RANGE + 2 * IDLE_RANGE * ease(t), earTrail: -1 }
  }
  if (u < EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT + EPISODE_DWELL_RIGHT)
    return { mirror: true, pose: IDLE_RANGE, earTrail: 0 }
  const t = (u - EPISODE_DWELL_LEFT - EPISODE_MOVE_RIGHT - EPISODE_DWELL_RIGHT) / EPISODE_MOVE_LEFT
  return { mirror: false, pose: IDLE_RANGE - 2 * IDLE_RANGE * ease(t), earTrail: 1 }
}

/** Walk-synced bob during an episode: two steps per move segment, still while dwelling. */
function episodeBob(u: number): boolean {
  if (u >= EPISODE_DWELL_LEFT && u < EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT)
    return Math.floor(((u - EPISODE_DWELL_LEFT) / EPISODE_MOVE_RIGHT) * 2) % 2 === 0
  if (u >= EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT + EPISODE_DWELL_RIGHT)
    return Math.floor(((u - EPISODE_DWELL_LEFT - EPISODE_MOVE_RIGHT - EPISODE_DWELL_RIGHT) / EPISODE_MOVE_LEFT) * 2) % 2 === 0
  return false
}

/**
 * Facing, horizontal offset and ear trail for a phase. The pet turns
 * *first*, then walks: each move segment starts already facing its
 * destination, dwells at each extreme, and glides between them on a
 * smoothstep, so the offset is continuous. `earTrail` shifts the ear rows
 * opposite the direction of travel (ears face away from the walk). Working
 * sways energetically and occasionally breaks into side-to-side walk
 * episodes; waiting sits calm and barely moves. The render rounds the
 * offset to whole columns, but the 40ms tick makes the steps read as
 * motion.
 */
export function petPose(state: PetState, phase: number): { mirror: boolean; pose: number; earTrail: number } {
  if (state === "working") {
    const episode = workingEpisode(phase)
    if (episode !== null) return episodePose(episode)
    const sway = 0.62 * Math.sin(phase * 2.35) + 0.38 * Math.sin(phase * 3.1 + 0.7)
    return { mirror: false, pose: sway * 2, earTrail: 0 }
  }
  if (state === "waiting") return { mirror: false, pose: Math.sin(phase * 0.9) * 0.8, earTrail: 0 }
  // Speaking: the pet bobs and sways gently with the speech — alive but calm,
  // no walk episodes, ears neutral.
  if (state === "speaking") return { mirror: false, pose: Math.sin(phase * 1.4) * 0.9, earTrail: 0 }
  const p = idlePosition(phase)
  const s1 = IDLE_DWELL_LEFT
  const s2 = s1 + IDLE_MOVE_RIGHT
  const s3 = s2 + IDLE_DWELL_RIGHT
  const s4 = s3 + IDLE_MOVE_LEFT
  if (p < s1) return { mirror: false, pose: -IDLE_RANGE, earTrail: 0 }
  if (p < s2)
    return { mirror: true, pose: -IDLE_RANGE + 2 * IDLE_RANGE * ease((p - s1) / IDLE_MOVE_RIGHT), earTrail: -1 }
  if (p < s3) return { mirror: true, pose: IDLE_RANGE, earTrail: 0 }
  if (p < s4)
    return { mirror: false, pose: IDLE_RANGE - 2 * IDLE_RANGE * ease((p - s3) / IDLE_MOVE_LEFT), earTrail: 1 }
  return { mirror: false, pose: -IDLE_RANGE, earTrail: 0 }
}

/**
 * Vertical bob, synced to the walk: two steps per move segment, still
 * while dwelling (except a rare hop), and a nod while working — during a
 * working walk episode the bob follows the walk instead. The blank row
 * below the art absorbs the rise, so the block never grows.
 */
export function petBobUp(state: PetState, phase: number, nowMs: number): boolean {
  if (state === "working") {
    const episode = workingEpisode(phase)
    if (episode !== null) return episodeBob(episode)
    return nowMs % 900 < 360
  }
  if (state === "waiting") return nowMs % 1_400 < 480
  // Speaking: a soft steady chatter-bob while the engine reads the reply.
  if (state === "speaking") return nowMs % 700 < 300
  const p = idlePosition(phase)
  const s1 = IDLE_DWELL_LEFT
  const s2 = s1 + IDLE_MOVE_RIGHT
  const s3 = s2 + IDLE_DWELL_RIGHT
  const s4 = s3 + IDLE_MOVE_LEFT
  if (p < s2 && p >= s1) return Math.floor(((p - s1) / IDLE_MOVE_RIGHT) * 2) % 2 === 0
  if (p >= s3 && p < s4) return Math.floor(((p - s3) / IDLE_MOVE_LEFT) * 2) % 2 === 0
  return nowMs % HOP_CYCLE_MS < HOP_MS
}

/** Blink with a hashed start offset per cycle, so blinks vary instead of ticking like a metronome. */
export function petBlink(nowMs: number): boolean {
  const block = Math.floor(nowMs / BLINK_CYCLE_MS)
  const start = (block * 997) % (BLINK_CYCLE_MS - BLINK_MS)
  return nowMs % BLINK_CYCLE_MS - start >= 0 && nowMs % BLINK_CYCLE_MS - start < BLINK_MS
}

/** Night-sleep window from local wall time: an idle pet dozes across these hours (Tamagotchi bedtime). */
export function petSleeping(nowMs: number): boolean {
  const hour = new Date(nowMs).getHours()
  return hour >= PET_NIGHT_START_HOUR || hour < PET_NIGHT_END_HOUR
}

/** Waiting-state ear twitch: 0 outside the brief flick window, else ±1 (alternating per period). */
export function petEarTwitch(nowMs: number): number {
  const block = Math.floor(nowMs / TWITCH_PERIOD_MS)
  const start = ((((block * 613) % 1000) + 1000) % 1000) / 1000 * (TWITCH_PERIOD_MS - TWITCH_MS)
  const local = nowMs % TWITCH_PERIOD_MS - start
  if (local < 0 || local >= TWITCH_MS) return 0
  return block % 2 === 0 ? 1 : -1
}

/**
 * Tamagotchi-style emote bubble over the pet's head: null outside the
 * hashed window, else the glyph plus its fade opacity (fades in over the
 * first third, out over the last third). Working stays quiet (the status
 * line says enough); idle day pets dream of ♪/♥, a waiting pet asks "?",
 * and a sleeping pet sighs "z" on a slower cadence.
 */
export function petEmote(state: PetState, nowMs: number, sleeping = false): { text: string; opacity: number } | null {
  if (state === "working") return null
  // Speaking: a steady speaker bubble — the pet is the voice right now, so the
  // bubble does not fade through a thought window; it rides the real speech.
  if (state === "speaking") return { text: "🔊", opacity: 1 }
  const period = sleeping ? SLEEP_EMOTE_PERIOD_MS : EMOTE_PERIOD_MS
  const span = sleeping ? SLEEP_EMOTE_MS : EMOTE_MS
  const block = Math.floor(nowMs / period)
  const start = ((((block * 769) % 1000) + 1000) % 1000) / 1000 * (period - span)
  const local = nowMs % period - start
  if (local < 0 || local >= span) return null
  const u = local / span
  const opacity = u < 1 / 3 ? ease(u * 3) : u > 2 / 3 ? ease((1 - u) * 3) : 1
  if (sleeping) return { text: "z", opacity }
  if (state === "waiting") return { text: "?", opacity }
  return { text: block % 2 === 0 ? "♪" : "♥", opacity }
}

/**
 * Feet stride for the bottom row while walking: alternates forward/back
 * with the two bob steps of each move segment, still while dwelling.
 * Shifting only the feet row (not the whole art) is what makes the walk
 * read as steps instead of a bobbing blob. Working strides only inside
 * walk episodes.
 */
export function petStep(state: PetState, phase: number) {
  if (state === "working") {
    const episode = workingEpisode(phase)
    if (episode === null) return 0
    const u = episode
    if (u >= EPISODE_DWELL_LEFT && u < EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT)
      return Math.floor(((u - EPISODE_DWELL_LEFT) / EPISODE_MOVE_RIGHT) * 2) % 2 === 0 ? 1 : -1
    if (u >= EPISODE_DWELL_LEFT + EPISODE_MOVE_RIGHT + EPISODE_DWELL_RIGHT)
      return Math.floor(((u - EPISODE_DWELL_LEFT - EPISODE_MOVE_RIGHT - EPISODE_DWELL_RIGHT) / EPISODE_MOVE_LEFT) * 2) % 2 === 0 ? -1 : 1
    return 0
  }
  if (state !== "idle") return 0
  const p = idlePosition(phase)
  const s1 = IDLE_DWELL_LEFT
  const s2 = s1 + IDLE_MOVE_RIGHT
  const s3 = s2 + IDLE_DWELL_RIGHT
  const s4 = s3 + IDLE_MOVE_LEFT
  if (p >= s1 && p < s2) return Math.floor(((p - s1) / IDLE_MOVE_RIGHT) * 2) % 2 === 0 ? 1 : -1
  if (p >= s3 && p < s4) return Math.floor(((p - s3) / IDLE_MOVE_LEFT) * 2) % 2 === 0 ? -1 : 1
  return 0
}

/**
 * Ease the displayed offset toward its target by at most `maxStep` columns
 * per tick, so a state change (idle → working, …) glides to its new motion
 * instead of teleporting. Normal motion moves far less than the cap, so
 * this only ever shows during transitions.
 */
export function petShownPose(current: number, target: number, maxStep: number) {
  if (target > current + maxStep) return current + maxStep
  if (target < current - maxStep) return current - maxStep
  return target
}

function shifted(row: string, pose: number) {
  const step = Math.round(pose)
  if (step > 0) return (" ".repeat(step) + row).slice(0, row.length)
  if (step < 0) return (row + " ".repeat(-step)).slice(0, row.length)
  return row
}

/** Phase advance per tick; a full 2π loop takes the state's cycle length. */
export function petPhaseStep(state: PetState) {
  return ((Math.PI * 2) / (state === "idle" ? IDLE_CYCLE_MS : BUSY_CYCLE_MS)) * TICK_MS
}

export function petState(input: { permissions: number; forms: number; running: boolean; speaking?: boolean }) {
  if (input.permissions > 0 || input.forms > 0) return "waiting" satisfies PetState
  if (input.running) return "working" satisfies PetState
  // Session truth leads: a speaking pet is an idle pet making sound, and a
  // working/waiting session outranks the speech overlay.
  if (input.speaking) return "speaking" satisfies PetState
  return "idle" satisfies PetState
}

export function SidebarPetView(props: {
  context: Plugin.Context
  /** Absent on session-less surfaces (Home): the pet stays idle there. */
  sessionID?: string
  enabled: boolean
  animations: boolean
  height: number
  mode: "dark" | "light"
  /** Height gate override; defaults to PET_MIN_HEIGHT (Home passes HOME_PET_MIN_HEIGHT). */
  minHeight?: number
  /** Resolved preset hex or #rrggbb from `pet.colour`; undefined follows the pet green per colour mode. */
  colour?: string
}) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const data = props.context.data
  const session = createMemo(() => (props.sessionID ? data.session.get(props.sessionID) : undefined))
  // TTS attribution rides a signal so the pet re-renders while speech plays.
  const [speakingID, setSpeakingID] = createSignal<string | undefined>(speakingSessionID())
  onCleanup(onSpeakingSessionChange(setSpeakingID))
  const state = createMemo(() =>
    props.sessionID
      ? petState({
          permissions: data.session.permission.list(props.sessionID)?.length ?? 0,
          forms: data.session.form.list(props.sessionID, session()?.location)?.length ?? 0,
          running:
            data.session.status(props.sessionID) === "running" ||
            (data.job.list(props.sessionID) ?? []).some((job) => job.status === "running"),
          speaking: speakingID() !== undefined && speakingID() === props.sessionID,
        })
      : ("idle" satisfies PetState),
  )
  const visible = createMemo(() => props.enabled && props.height >= (props.minHeight ?? PET_MIN_HEIGHT))
  const [phase, setPhase] = createSignal(0)
  const [now, setNow] = createSignal(Date.now())
  const [greetAt, setGreetAt] = createSignal(Date.now())
  // Displayed offset/facing, eased toward petPose each tick so state
  // changes glide instead of teleporting; starts centered.
  const [shownPose, setShownPose] = createSignal(0)
  const [shownMirror, setShownMirror] = createSignal(false)
  // Ear rows trail opposite the walk direction; discrete by design (the
  // flick reads as ears, not as a glide).
  const [shownEarTrail, setShownEarTrail] = createSignal(0)
  createEffect(() => {
    if (props.sessionID) setGreetAt(Date.now())
  })
  createEffect(() => {
    if (!visible() || !props.animations) return
    const timer = setInterval(() => {
      const next = phase() + petPhaseStep(state())
      setPhase(next)
      setNow(Date.now())
      const target = petPose(state(), next)
      const eased = petShownPose(shownPose(), target.pose, 0.75)
      setShownPose(eased)
      // Turn in place at segment starts (offset already matches), but
      // wait until the glide has caught up before flipping facing
      // after a state change.
      setShownMirror((prev) => (prev === target.mirror || Math.abs(eased - target.pose) <= 0.75 ? target.mirror : prev))
      setShownEarTrail(target.earTrail)
    }, TICK_MS)
    onCleanup(() => clearInterval(timer))
  })

  /** Greeting timeline: fade in, ~1s of glow and breathing at the peak, 3s fade out, then invisible. */
  const greeting = () => {
    if (!props.animations) return 1
    const t = now() - greetAt()
    if (t < GREET_IN_MS) return ease(t / GREET_IN_MS)
    if (t < GREET_IN_MS + GREET_PEAK_MS)
      return 1 + 0.25 * Math.sin(((t - GREET_IN_MS) / GREET_PEAK_MS) * Math.PI)
    const out = t - GREET_IN_MS - GREET_PEAK_MS
    return out < GREET_OUT_MS ? 1 - ease(out / GREET_OUT_MS) : 0
  }
  /** Night sleep: an idle pet dozes across the night hours (Tamagotchi bedtime). */
  const sleeping = () => props.animations && state() === "idle" && petSleeping(now())
  /** Emote bubble over the head; working stays quiet (the status line says enough). */
  const emote = () => (props.animations ? petEmote(state(), now(), sleeping()) : null)
  const emoteColor = () => {
    const bubble = emote()
    if (!bubble) return theme.text.base
    return mix(theme.background.base, tint(), bubble.opacity)
  }
  const PET_LINE_KEYS: Record<PetState, string> = {
    idle: "sidebar.petIdle",
    working: "sidebar.petWorking",
    waiting: "sidebar.petWaiting",
    speaking: "sidebar.petSpeaking",
  }
  const lineText = () => (sleeping() ? t(lang(), "sidebar.petSleeping") : t(lang(), PET_LINE_KEYS[state()]))
  const lineHidden = () => props.animations && !sleeping() && state() === "idle" && greeting() <= 0.02
  const lineColor = () => {
    if (sleeping()) return theme.text.muted
    if (lineHidden()) return theme.background.base
    if (state() === "waiting") return theme.text.feedback.warning.base
    const glow = greeting()
    if (glow > 1) return mix(tint(), WHITE, Math.min(1, (glow - 1) * 4))
    // Settle on the readable muted tone: fading the idle line toward the
    // background left it barely visible on dark themes (owner report).
    return theme.text.muted
  }

  const tint = () =>
    state() === "waiting"
      ? theme.text.feedback.warning.base
      : RGBA.fromHex(props.colour ?? (props.mode === "light" ? PET_GREEN.light : PET_GREEN.dark))
  const glyph = (rowIndex: number, col: number, line: string, ch: string) => {
    if (ch === " " || !props.animations) return tint()
    // Blink — or closed eyes while sleeping: the two eye glyphs on the
    // head row darken.
    if (rowIndex === 2 && (ch === "▛" || ch === "▜") && (sleeping() || petBlink(now()))) return mix(tint(), BLACK, 0.85)
    const first = line.search(/\S/)
    const last = line.length - 1 - [...line].reverse().findIndex((value) => value !== " ")
    // Sparkle runs on wall time (~1.1s) so it reads as shimmer, not as the
    // slow idle wave; the phase wave only sets the broad light gradient.
    // Sleeping flattens the shimmer to a slow, shallow breath.
    const sparkle = sleeping() ? 0 : 0.5 + 0.5 * Math.sin((now() / 1_100) * Math.PI * 2 + rowIndex * 1.1 + col * 0.35)
    const gradient = 0.5 + 0.5 * Math.sin(phase() + rowIndex * 1.08 + col * 0.32)
    const breath = sleeping()
      ? 0.965 + 0.035 * Math.sin(((now() % 6_000) / 6_000) * Math.PI * 2)
      : 0.93 + 0.07 * Math.sin(((now() % 3_000) / 3_000) * Math.PI * 2)
    const wave = (gradient * 0.35 + sparkle * 0.65) * breath
    let color = mix(mix(tint(), WHITE, 0.14), mix(tint(), BLACK, 0.48), Math.max(0, Math.min(1, wave * 0.52)))
    if (last > first) {
      const t = (col - first) / (last - first)
      const edge = 1 - 4 * t * (1 - t)
      if (edge > 0) color = mix(color, BLACK, edge * EDGE_SHADOW)
    }
    // Antenna tips catch extra light while the pet is mid-step.
    if (rowIndex < 2 && !sleeping() && petBobUp(state(), phase(), now())) color = mix(color, WHITE, 0.1)
    return color
  }
  /** Per-row extra shift: the ear rows trail opposite the walk (plus a waiting twitch); the feet row strides. Sleep stills everything. */
  const rowExtraShift = (index: number, lastIndex: number) => {
    if (!props.animations || sleeping()) return 0
    if (index < EAR_ROWS) return shownEarTrail() + (state() === "waiting" ? petEarTwitch(now()) : 0)
    if (index === lastIndex) return petStep(state(), phase())
    return 0
  }
  const rows = createMemo(() => {
    const sleep = sleeping()
    const pose = props.animations && !sleep ? { mirror: shownMirror(), pose: shownPose() } : { mirror: false, pose: 0 }
    const source = pose.mirror ? PET_ROWS_MIRRORED : PET_ROWS
    const art = source.map((row, index) => shifted(row, pose.pose + rowExtraShift(index, source.length - 1)))
    // One reserved blank row: the bob moves the art into it instead of
    // growing or shrinking the block.
    return props.animations && !sleep && petBobUp(state(), phase(), now()) ? [...art, ""] : ["", ...art]
  })

  return (
    <Show when={visible()}>
      {/* No gap rows: the bob's reserved blank row (inside the art block) and
          the always-reserved status row already separate heading, art, and
          status, so the block stays one tight unit while animation runs. */}
      <box>
        <SidebarHeading theme={theme} />
        {/* Always rendered: the emote bubble row fades to the background
            colour instead of unmounting, so the block height never changes. */}
        <box alignItems="center">
          <text fg={emoteColor()} wrapMode="none">
            {emote()?.text ?? " "}
          </text>
        </box>
        {/* One constant blank row above the art (in addition to the bob's
            reserved row inside it) so the heading rule never touches the pet. */}
        <box alignItems="center" paddingTop={1}>
          <For each={rows()}>
            {(row, index) => (
              <text wrapMode="none">
                <For each={[...row]}>
                  {(char, col) => <span style={{ fg: glyph(index(), col(), row, char) }}>{char}</span>}
                </For>
              </text>
            )}
          </For>
        </box>
        {/* Always rendered: the greeting fades to the background colour
            instead of unmounting, so the pet never shifts down. */}
        <box alignItems="center">
          <text fg={lineColor()} wrapMode="none">
            {lineText()}
          </text>
        </box>
      </box>
    </Show>
  )
}

function SidebarPet(props: { context: Plugin.Context; sessionID?: string; minHeight?: number }) {
  const config = useConfig().data
  const themes = useThemes()
  const dimensions = useTerminalDimensions()
  return (
    <SidebarPetView
      context={props.context}
      sessionID={props.sessionID}
      enabled={config.pet?.enabled ?? true}
      animations={config.animations ?? true}
      height={dimensions().height}
      minHeight={props.minHeight}
      mode={themes.mode()}
      colour={config.pet?.colour}
    />
  )
}

export default Plugin.define({
  id: "evo.sidebar.pet",
  setup(context) {
    context.ui.slot({
      append: "sidebar.footer",
      render: (props) => <SidebarPet context={context} sessionID={props.sessionID} />,
    })
    // The empty session screen (Home) has no sidebar and no session: the pet
    // keeps the same idle companion there, claimed into the home footer below
    // the prompt. Prepend (not append) puts the pet block before the status
    // row, so the version sits at the bottom-right inside the pet's area —
    // a corner the centered patrol never reaches. The home layout's flexGrow
    // spacers absorb its rows, so it fills the bottom margin instead of
    // displacing anything. No scroll viewport to protect here, so the home
    // mount uses the lower HOME_PET_MIN_HEIGHT gate.
    context.ui.slot({
      prepend: "home.footer",
      render: () => <SidebarPet context={context} minHeight={HOME_PET_MIN_HEIGHT} />,
    })
  },
})
