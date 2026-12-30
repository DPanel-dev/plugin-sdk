import dpanel, { type DownloadResult, type EventHandler, type MessageOption, type NotificationOption,
  type RuntimeInfo, type UIType } from "@dpanel-dev/plugin-sdk"
import { createBridge, type BridgeOption } from "@dpanel-dev/plugin-sdk/bridge"
import type { PluginService as AppService } from "./fixtures/plugin-service.js"
import { startApp, destroyApp } from "wujie"

export const option = {
  type: "wujie",
  wujie: { startApp, destroyApp },
  name: "test",
  container: document.body,
  url: "https://plugin.example",
  runtime: { locale: "zh-CN", version: "demo", theme: "light" },
  allow: ["file.download", "clipboard.writeText", "window.openExternal"],
  ui: {
    message({ type, content }) {
      const level: UIType = type
      console.log(level, content)
    },
    async notification({ title, content, duration }) { console.log(title, content, duration) }
  },
  window: {
    setTitle(title) { document.title = title },
    async setFullscreen(fullscreen) { document.body.toggleAttribute("data-fullscreen", fullscreen) },
    close() {}, reload() {}
  }
} satisfies BridgeOption
const bridge = createBridge(option)
createBridge({ ...option, wujie: { ...option.wujie, option: { credentials: "same-origin", cache: "no-store" } } })
await bridge.mount()
const info: RuntimeInfo = await dpanel.runtime.getInfo()
const message: MessageOption = { content: "Saved" }
const notification: NotificationOption = { title: "Task", content: "Done", type: "success", duration: 1.5 }
const feedback: Promise<void> = dpanel.ui.message(message)
await dpanel.ui.notification(notification)
// @ts-expect-error Notifications need a title.
dpanel.ui.notification(message)
// @ts-expect-error Only notifications accept titles.
dpanel.ui.message({ title: "Task", content: "Done" })
// @ts-expect-error Loading indicators are not a supported message type.
dpanel.ui.message({ content: "Wait", type: "loading" })
// @ts-expect-error Confirm dialogs are not part of the UI contract.
dpanel.ui.confirm({ title: "Continue" })
const onChange: EventHandler = payload => console.log(payload)
await dpanel.event.on("runtime.change", onChange)
const sent: boolean = bridge.emit("runtime.change", { theme: "dark" })
await dpanel.event.off("runtime.change", onChange)
bridge.emit("user.logout")
// @ts-expect-error The plugin cannot publish host events.
dpanel.event.emit("user.logout")
const action: Promise<void> = dpanel.window.openExternal("https://plugin.example/")
await dpanel.window.setTitle("Demo")
await dpanel.window.setFullscreen(false)
await dpanel.window.reload()
await dpanel.window.close()
// @ts-expect-error Fullscreen takes an explicit boolean, not a toggle string.
dpanel.window.setFullscreen("true")
if (info.capabilities.includes("clipboard.writeText")) {
  const copy: Promise<void> = dpanel.clipboard.writeText("test")
  await copy
}
if (info.capabilities.includes("file.download")) {
  const result: DownloadResult = await dpanel.file.download({ filename: "test.txt", data: new Blob(["test"]) })
  console.log(result.status)
}
await bridge.destroy()

// The app can use its own contract before the SDK ships that declaration.
const service: AppService["v1"]["getContainerList"] = async option => {
  option?.image?.trim()
  return { list: [] }
}
createBridge<AppService>({ ...option, service: { v1: { getContainerList: service } } })
// @ts-expect-error The host implementation must match its own contract.
createBridge<AppService>({ ...option, service: { v1: { getContainerList: async () => ({ raw: true }) } } })
// The app may already be defining a new version before the next SDK release.
createBridge<{ v2: { query(name: string): Promise<string> } }>({ ...option, service: { v2: { query: async name => name } } })
