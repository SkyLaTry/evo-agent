import HomeFooter from "../feature-plugins/home/footer"
import PromptBtw from "../feature-plugins/prompt/btw"
import PromptHeader from "../feature-plugins/prompt/header"
import PromptFooter from "../feature-plugins/prompt/footer"
import SidebarActivity from "../feature-plugins/sidebar/activity"
import SidebarAgents from "../feature-plugins/sidebar/agents"
import SidebarContext from "../feature-plugins/sidebar/context"
import SidebarFooter from "../feature-plugins/sidebar/footer"
import SidebarLimit from "../feature-plugins/sidebar/limit"
import SidebarMcp from "../feature-plugins/sidebar/mcp"
import SidebarPet from "../feature-plugins/sidebar/pet"
import SidebarRlm from "../feature-plugins/sidebar/rlm"
import SidebarJepa from "../feature-plugins/sidebar/jepa"
import SidebarTodo from "../feature-plugins/sidebar/todo"
import SidebarTimer from "../feature-plugins/sidebar/timer"
import DiffViewer from "../feature-plugins/system/diff-viewer"
import Notifications from "../feature-plugins/system/notifications"
import Plugins from "../feature-plugins/system/plugins"
import Storybook from "../feature-plugins/system/storybook"
import Stats from "../feature-plugins/system/stats"
import Harnesses from "../feature-plugins/system/harnesses"
import EmailManager from "../feature-plugins/system/email"
import Latex from "@opencode/latex/plugin"
import Merman from "@opencode/merman/plugin"

export const builtins = [
  HomeFooter,
  PromptFooter,
  PromptBtw,
  PromptHeader,
  SidebarActivity,
  SidebarContext,
  SidebarAgents,
  SidebarLimit,
  SidebarMcp,
  SidebarRlm,
  SidebarJepa,
  SidebarTodo,
  SidebarTimer,
  SidebarFooter,
  SidebarPet,
  Notifications,
  Plugins,
  Stats,
  Harnesses,
  EmailManager,
  Merman,
  Latex,
  // The storybook is a development tool; keep its route and palette commands out of
  // normal launches and register it only for OPENCODE_STORY runs.
  ...(process.env.OPENCODE_STORY ? [Storybook] : []),
  DiffViewer,
]
