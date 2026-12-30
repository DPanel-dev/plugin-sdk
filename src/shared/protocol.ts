export const channel = "dpanel.plugin"
export const version = 1
export const downloadMethod = "file.download"
export const writeTextMethod = "clipboard.writeText"
export const openExternalMethod = "window.openExternal"
export type BrowserCapability = typeof downloadMethod | typeof writeTextMethod | typeof openExternalMethod
export const windowActionList = ["close", "reload", "setTitle", "setFullscreen"] as const
export const uiActionList = ["message", "notification"] as const
export const eventMethodList = ["event.on", "event.off"] as const
export const capabilityList = [downloadMethod, writeTextMethod, openExternalMethod,
  ...windowActionList.map(action => `window.${action}` as const), ...eventMethodList,
  ...uiActionList.map(action => `ui.${action}` as const)] as const
export type ServiceMethod = `service.v${number}.${string}`
export type Capability = typeof capabilityList[number] | ServiceMethod
export interface ServiceNotice {
  status: "deprecated" | "removed"
  reason: string
  replacement: ServiceMethod
}
export type Environment = "iframe" | "wujie" | "standalone"

export interface HostRuntime {
  version: string
  locale: string
  theme: string
  serverVersion?: string
}

export interface RuntimeInfo {
  environment: Environment
  client: { language: string }
  host?: HostRuntime
  capabilities: Capability[]
  serviceNotice?: Partial<Record<ServiceMethod, ServiceNotice>>
}

export interface DownloadOption {
  filename: string
  data: Blob
}

export interface DownloadResult {
  status: "initiated"
}

export type UIType = "info" | "success" | "warning" | "error"

export interface MessageOption {
  content: string
  type?: UIType
  duration?: number
}

export interface NotificationOption extends MessageOption {
  title: string
}

export type UIMessage = MessageOption & { type: UIType }
export type UINotification = NotificationOption & { type: UIType }

export interface HostPort {
  version: number
  port: MessagePort
}

export interface EventMessage {
  type: "event"
  version: typeof version
  name: string
  payload: unknown
}

export function checkEventName(name: unknown): asserts name is string {
  if (typeof name !== "string" || !name || name.trim() !== name || /[\x00-\x1f\x7f]/.test(name)) {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid event name")
  }
}

export type WindowRequest =
  | { method: "window.close" | "window.reload" }
  | { method: "window.setTitle"; params: string }
  | { method: "window.setFullscreen"; params: boolean }
  | { method: typeof openExternalMethod; params: string }

export type UIRequest =
  | { method: "ui.message"; params: UIMessage }
  | { method: "ui.notification"; params: UINotification }

export type Request =
  | WindowRequest
  | UIRequest
  | { method: "runtime.getInfo" }
  | { method: typeof eventMethodList[number]; params: string }
  | { method: typeof downloadMethod; params: DownloadOption }
  | { method: typeof writeTextMethod; params: string }
  | { method: ServiceMethod; params: unknown[] }

const errorCodeList = ["INVALID_ARGUMENT", "UNSUPPORTED", "DENIED", "TIMEOUT", "CLOSED", "PROTOCOL", "FAILED", "REMOVED"] as const
export type ErrorCode = typeof errorCodeList[number]

export class DPanelError extends Error {
  constructor(readonly code: ErrorCode, message: string, option?: ErrorOptions) {
    super(message, option)
    this.name = "DPanelError"
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isServiceMethod(value: unknown): value is ServiceMethod {
  if (typeof value !== "string") return false
  const match = /^service\.v[1-9]\d*\.([A-Za-z_$][\w$]*)$/.exec(value)
  return !!match && match[1] !== "then" && match[1] !== "prototype" && !Object.hasOwn(Object.prototype, match[1])
}

export function readServiceNotice(value: unknown): ServiceNotice {
  if (!isRecord(value) || !Object.hasOwn(value, "status") || !Object.hasOwn(value, "reason") ||
      !Object.hasOwn(value, "replacement") || (value.status !== "deprecated" && value.status !== "removed") ||
      typeof value.reason !== "string" || !value.reason.trim() || !isServiceMethod(value.replacement)) {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid service notice")
  }
  return { status: value.status, reason: value.reason, replacement: value.replacement }
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return errorCodeList.some(code => value === code)
}

export function checkTimeout(ms: number) {
  if (!Number.isInteger(ms) || ms <= 0 || ms > 2147483647) {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid timeoutMs")
  }
}

// Only forward public fields, even if the panel passed a larger settings object.
export function readRuntime(value: unknown): HostRuntime {
  if (!isRecord(value) || typeof value.version !== "string" || typeof value.locale !== "string" ||
      typeof value.theme !== "string" || (value.serverVersion !== undefined && typeof value.serverVersion !== "string")) {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid host runtime")
  }
  const { version, locale, theme, serverVersion } = value
  return serverVersion === undefined ? { version, locale, theme } : { version, locale, theme, serverVersion }
}

export function readClipboardText(value: unknown): string {
  if (typeof value !== "string") throw new DPanelError("INVALID_ARGUMENT", "Expected clipboard text")
  return value
}

export function readUIRequest(method: UIRequest["method"], value: unknown): UIRequest {
  if (!isRecord(value) || Object.keys(value).some(key => key !== "type" && key !== "content" &&
      key !== "duration" && !(method === "ui.notification" && key === "title"))) {
    throw new DPanelError("INVALID_ARGUMENT", `Invalid options for ${method}`)
  }
  const { type = "info", content, duration } = value
  if (type !== "info" && type !== "success" && type !== "warning" && type !== "error") {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid message type")
  }
  if (typeof content !== "string" || !content.trim()) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected message content")
  }
  const params: UIMessage = { type, content }
  if (duration !== undefined) {
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0 || duration * 1000 > 2147483647) {
      throw new DPanelError("INVALID_ARGUMENT", "Invalid display duration in seconds")
    }
    params.duration = duration
  }
  if (method === "ui.message") return { method, params }
  const { title } = value
  if (typeof title !== "string" || !title.trim()) throw new DPanelError("INVALID_ARGUMENT", "Expected notification title")
  return { method, params: { ...params, title } }
}

export function readWindowRequest(method: string, params?: unknown): WindowRequest {
  switch (method) {
    case "window.close":
    case "window.reload":
      if (params === undefined) return { method }
      break
    case "window.setTitle":
      if (typeof params === "string" && params.trim() && !/[\x00-\x1f\x7f]/.test(params)) return { method, params }
      break
    case "window.setFullscreen":
      if (typeof params === "boolean") return { method, params }
      break
    case openExternalMethod:
      if (typeof params === "string" && /^https?:\/\/[^/]/i.test(params) &&
          !/[\\\x00-\x1f\x7f]/.test(params) && URL.canParse(params)) {
        const url = new URL(params)
        if (!url.username && !url.password) return { method, params: url.href }
      }
      break
    default:
      throw new DPanelError("UNSUPPORTED", "Unknown window action")
  }
  throw new DPanelError("INVALID_ARGUMENT", `Invalid argument for ${method}`)
}

export function readDownload(value: unknown): DownloadOption {
  if (!isRecord(value) || typeof value.filename !== "string" || !value.filename.trim() ||
      /[\\/\x00-\x1f\x7f]/.test(value.filename) || /^\.{1,2}$/.test(value.filename.trim()) || !(value.data instanceof Blob)) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected a filename and Blob")
  }
  return { filename: value.filename, data: value.data }
}
