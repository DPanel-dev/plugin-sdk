import { createSDK } from "./sdk/index.js"

export { createSDK, type SDKOption } from "./sdk/index.js"
export { DPanelError } from "./shared/protocol.js"
export type { PluginService } from "./plugin-service.js"
export type {
  Capability, DownloadOption, DownloadResult, Environment, ErrorCode, HostRuntime, RuntimeInfo, ServiceMethod, ServiceNotice
} from "./shared/protocol.js"

export default createSDK()
