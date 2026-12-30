import { createBridge, DPanelError } from "@dpanel-dev/plugin-sdk/bridge"
import { startApp, destroyApp } from "wujie"

const query = new URLSearchParams(location.search)
const type = query.get("type") === "wujie" ? "wujie" : "iframe"
const state = document.querySelector("#state")
const container = document.querySelector("#container")
const url = PLUGIN_URL
const runtime = { version: "demo", locale: "zh-CN", theme: "light" }
document.querySelector("#standalone").href = url

const feedback = document.querySelector("#feedback")
let feedbackTimer
function hideFeedback() {
  clearTimeout(feedbackTimer)
  feedback.hidden = true
}
document.querySelector("#dismiss").onclick = hideFeedback
function showFeedback({ type, title, content, duration = 3 }) {
  clearTimeout(feedbackTimer)
  feedback.dataset.type = type
  document.querySelector("#source").textContent = title ? `示例插件 · ${title}` : "示例插件"
  document.querySelector("#content").textContent = content
  feedback.hidden = false
  if (duration > 0) feedbackTimer = setTimeout(hideFeedback, duration * 1000)
}

// 模拟数据只存在于示例面板。由宿主挑选可公开的字段。
async function getContainerList(option = {}) {
  if (!option || typeof option !== "object" || Array.isArray(option) ||
      (option.image !== undefined && typeof option.image !== "string") ||
      (option.siteTitle !== undefined && typeof option.siteTitle !== "string")) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected container filters")
  }
  const data = [{ Id: "demo", Names: ["/web"], Image: "nginx:alpine", State: "running", Status: "Up", Labels: {} }]
  return {
    list: data.filter(item => (!option.image && !option.siteTitle) || (option.image && item.Image.includes(option.image)) ||
      (option.siteTitle && item.Names.some(name => name.includes(option.siteTitle))))
      .map(({ Id, Names, Image, State, Status }) => ({ Id, Names, Image, State, Status }))
  }
}

const bridge = createBridge({
  container, name: "certificate-demo", type, url, runtime,
  wujie: { startApp, destroyApp, option: { credentials: "same-origin" } },
  service: query.has("deny") ? {} : { v1: { getContainerList } },
  ui: query.has("deny") ? {} : { message: showFeedback, notification: showFeedback },
  window: query.has("deny") ? {} : {
    close: () => run(bridge.destroy),
    reload: () => run(bridge.reload),
    setTitle(title) { document.querySelector("#title").textContent = title },
    setFullscreen(fullscreen) {
      container.style.cssText = fullscreen
        ? "position:fixed; inset:0; background:white; overflow:auto" : "height:420px"
    }
  },
  allow: query.has("deny") ? [] : ["file.download", "clipboard.writeText", "window.openExternal"]
})

let currentAction
async function run(action) {
  hideFeedback()
  const task = action()
  currentAction = task
  state.textContent = action === bridge.destroy ? "关闭中" : "加载中"
  let message
  try {
    await task
    message = action === bridge.destroy ? "已关闭" : "已加载"
  } catch (error) {
    message = `${error.code}: ${error.message}`
  }
  // A cancelled reload can finish after the window has already closed.
  if (currentAction === task) state.textContent = message
}

document.querySelector("#theme").onclick = () => {
  runtime.theme = runtime.theme === "light" ? "dark" : "light"
  bridge.updateRuntime({ theme: runtime.theme })
  bridge.emit("runtime.change", { theme: runtime.theme })
}
document.querySelector("#reload").onclick = () => run(bridge.reload)
document.querySelector("#destroy").onclick = () => run(bridge.destroy)
run(bridge.mount)
