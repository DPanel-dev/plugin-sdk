import dpanel, { type DownloadResult, type RuntimeInfo } from "@dpanel-dev/plugin-sdk"
import { createBridge, type BridgeOption } from "@dpanel-dev/plugin-sdk/bridge"
import { startApp, destroyApp } from "wujie"

const option = {
  type: "wujie",
  wujie: { startApp, destroyApp },
  name: "test",
  container: document.body,
  url: "https://plugin.example",
  runtime: { locale: "zh-CN", version: "demo", theme: "light" },
  allow: ["file.download", "clipboard.writeText"]
} satisfies BridgeOption
const bridge = createBridge(option)
createBridge({ ...option, wujie: { ...option.wujie, option: { credentials: "same-origin", cache: "no-store" } } })
await bridge.mount()
const info: RuntimeInfo = await dpanel.runtime.getInfo()
if (info.capabilities.includes("clipboard.writeText")) {
  const copy: Promise<void> = dpanel.clipboard.writeText("test")
  await copy
}
if (info.capabilities.includes("file.download")) {
  const result: DownloadResult = await dpanel.file.download({ filename: "test.txt", data: new Blob(["test"]) })
  console.log(result.status)
}
await bridge.destroy()
