import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"
import { startApp, destroyApp } from "wujie"

const query = new URLSearchParams(location.search)
const type = query.get("type") === "wujie" ? "wujie" : "iframe"
const state = document.querySelector("#state")
const container = document.querySelector("#container")
const url = PLUGIN_URL
const runtime = { version: "demo", locale: "zh-CN", theme: "light" }
document.querySelector("#standalone").href = url

const bridge = createBridge({
  container, name: "certificate-demo", type, url, runtime,
  wujie: { startApp, destroyApp, option: { credentials: "same-origin" } },
  allow: query.has("deny") ? [] : ["file.download", "clipboard.writeText"]
})

let currentAction
async function run(action) {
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
}
document.querySelector("#reload").onclick = () => run(bridge.reload)
document.querySelector("#destroy").onclick = () => run(bridge.destroy)
run(bridge.mount)
