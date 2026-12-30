import { createSDK } from "./sdk/index.js"

export { createSDK, type SDKOption } from "./sdk/index.js"
export type { EventHandler } from "./sdk/connection.js"
export { DPanelError } from "./shared/protocol.js"
export type { PluginService } from "./plugin-service.js"
export type {
  Capability, DownloadOption, DownloadResult, Environment, ErrorCode, HostRuntime, MessageOption, NotificationOption,
  RuntimeInfo, ServiceMethod, ServiceNotice, UIType
} from "./shared/protocol.js"

export default createSDK()
