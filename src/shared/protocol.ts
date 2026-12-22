export const channel = "dpanel.plugin"
export const version = 1
export const downloadMethod = "file.download"
export const writeTextMethod = "clipboard.writeText"
export const capabilityList = [downloadMethod, writeTextMethod] as const
export type BrowserCapability = typeof capabilityList[number]
export type ServiceMethod = `service.v${number}.${string}`
export type Capability = BrowserCapability | ServiceMethod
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

export interface HostPort {
  version: number
  port: MessagePort
}

export type Request =
  | { method: "runtime.getInfo" }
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

export function readDownload(value: unknown): DownloadOption {
  if (!isRecord(value) || typeof value.filename !== "string" || !value.filename.trim() ||
      /[\\/\x00-\x1f\x7f]/.test(value.filename) || /^\.{1,2}$/.test(value.filename.trim()) || !(value.data instanceof Blob)) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected a filename and Blob")
  }
  return { filename: value.filename, data: value.data }
}
