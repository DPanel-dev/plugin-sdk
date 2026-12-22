import dpanel, { type DownloadResult, type RuntimeInfo } from "@dpanel-dev/plugin-sdk"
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
