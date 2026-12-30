import { browserCapabilityList, openExternal, writeClipboardText } from "../shared/browser.js"
import { BrowserDownload } from "../shared/download.js"
import {
  DPanelError, capabilityList, checkEventName, checkTimeout, downloadMethod, isRecord, isServiceMethod, readClipboardText, readDownload,
  openExternalMethod, readRuntime, readServiceNotice, readUIRequest, readWindowRequest, writeTextMethod,
  type DownloadOption, type DownloadResult, type HostPort, type MessageOption, type NotificationOption,
  type RuntimeInfo, type UIRequest, type WindowRequest
} from "../shared/protocol.js"
import type { PluginService } from "../plugin-service.js"
import { Connection, type EventHandler } from "./connection.js"

export interface SDKOption {
  timeoutMs?: number
  serviceTimeoutMs?: number
  hostOrigin?: string
}

export function createSDK({ timeoutMs = 5000, serviceTimeoutMs = 30000, hostOrigin }: SDKOption = {}) {
  checkTimeout(timeoutMs)
  checkTimeout(serviceTimeoutMs)
  if (hostOrigin !== undefined && (!URL.canParse(hostOrigin) ||
      !/^https?:\/\//.test(hostOrigin) || new URL(hostOrigin).origin !== hostOrigin)) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected a panel origin")
  }
  const connection = new Connection(timeoutMs, hostOrigin)
  const download = new BrowserDownload()
  function cleanup() {
    connection.close()
    download.destroy()
  }

  function context() {
    const target = window as Window & {
      __POWERED_BY_WUJIE__?: boolean
      $wujie?: { props?: { dpanel?: HostPort } }
    }
    window.addEventListener("pagehide", cleanup, { once: true })
    if (target.__POWERED_BY_WUJIE__ || target.$wujie) {
      const bridge = target.$wujie?.props?.dpanel
      if (!bridge?.port) throw new DPanelError("UNSUPPORTED", "Missing Wujie Bridge")
      return { environment: "wujie", bridge } as const
    }
    return { environment: window.parent === window ? "standalone" : "iframe" } as const
  }

  async function getInfo(): Promise<RuntimeInfo> {
    const { environment, bridge } = context()
    const client = { language: navigator.language }
    if (environment === "standalone") {
      return { environment, client, capabilities: browserCapabilityList() }
    }
    const info = await connection.request({ method: "runtime.getInfo" }, bridge)
    if (!isRecord(info) || !Array.isArray(info.capabilities)) throw new DPanelError("PROTOCOL", "Invalid runtime info")
    const { capabilities: hostCapabilityList } = info
    try {
      const result: RuntimeInfo = {
        environment, client, host: readRuntime(info.host),
        capabilities: [
          ...capabilityList.filter(method => hostCapabilityList.includes(method)),
          ...hostCapabilityList.filter(isServiceMethod)
        ]
      }
      if (info.serviceNotice !== undefined) {
        if (!isRecord(info.serviceNotice)) throw new DPanelError("PROTOCOL", "Invalid service notice")
        result.serviceNotice = {}
        for (const [method, notice] of Object.entries(info.serviceNotice)) {
          if (isServiceMethod(method)) result.serviceNotice[method] = readServiceNotice(notice)
        }
      }
      return result
    } catch (cause) {
      throw new DPanelError("PROTOCOL", "Invalid host runtime", { cause })
    }
  }

  async function requestWindow(method: WindowRequest["method"], params?: unknown): Promise<void> {
    const request = readWindowRequest(method, params)
    const { environment, bridge } = context()
    if (environment === "standalone") {
      if (request.method === openExternalMethod) return openExternal(request.params)
      throw new DPanelError("UNSUPPORTED", "Window control requires a panel")
    }
    const result = await connection.request(request, bridge)
    if (result !== undefined) throw new DPanelError("PROTOCOL", "Invalid window result")
  }

  async function requestUI(method: UIRequest["method"], option: MessageOption | NotificationOption): Promise<void> {
    const request = readUIRequest(method, option)
    const { environment, bridge } = context()
    if (environment === "standalone") throw new DPanelError("UNSUPPORTED", "UI requires a panel")
    const result = await connection.request(request, bridge)
    if (result !== undefined) throw new DPanelError("PROTOCOL", "Invalid UI result")
  }

  return {
    event: {
      async on(name: string, handler: EventHandler): Promise<void> {
        checkEventName(name)
        if (typeof handler !== "function") throw new DPanelError("INVALID_ARGUMENT", "Expected an event handler")
        const { environment, bridge } = context()
        if (environment === "standalone") throw new DPanelError("UNSUPPORTED", "Events require a panel")
        return connection.subscribe(name, handler, bridge)
      },
      async off(name: string, handler: EventHandler): Promise<void> {
        checkEventName(name)
        if (typeof handler !== "function") throw new DPanelError("INVALID_ARGUMENT", "Expected an event handler")
        return connection.unsubscribe(name, handler)
      }
    },
    ui: {
      message: (option: MessageOption) => requestUI("ui.message", option),
      notification: (option: NotificationOption) => requestUI("ui.notification", option)
    },
    window: {
      close: () => requestWindow("window.close"),
      reload: () => requestWindow("window.reload"),
      setTitle: (title: string) => requestWindow("window.setTitle", title),
      setFullscreen: (fullscreen: boolean) => requestWindow("window.setFullscreen", fullscreen),
      openExternal: (url: string) => requestWindow(openExternalMethod, url)
    },
    service: new Proxy<PluginService>(Object.create(null), {
      get(_, version) {
        if (typeof version !== "string" || !/^v[1-9]\d*$/.test(version)) return undefined
        return new Proxy(Object.create(null), {
          get(_, name) {
            if (typeof name !== "string") return undefined
            const method = `service.${version}.${name}`
            if (!isServiceMethod(method)) return undefined
            return async (...params: unknown[]) => {
              const { environment, bridge } = context()
              if (environment === "standalone") throw new DPanelError("UNSUPPORTED", "Service requires a panel")
              return connection.request({ method, params }, bridge, serviceTimeoutMs)
            }
          }
        })
      }
    }),
    runtime: {
      getInfo,
      async supports(method: string) {
        return (await getInfo()).capabilities.some(value => value === method)
      }
    },
    clipboard: {
      async writeText(text: string): Promise<void> {
        const params = readClipboardText(text)
        const { environment, bridge } = context()
        if (environment === "standalone") return writeClipboardText(params)
        const result = await connection.request({ method: writeTextMethod, params }, bridge)
        if (result !== undefined) throw new DPanelError("PROTOCOL", "Invalid clipboard write result")
      }
    },
    file: {
      async download(option: DownloadOption): Promise<DownloadResult> {
        const params = readDownload(option)
        const { environment, bridge } = context()
        if (environment === "standalone") return download.start(params)
        const result = await connection.request({ method: downloadMethod, params }, bridge)
        if (!isRecord(result) || result.status !== "initiated") throw new DPanelError("PROTOCOL", "Invalid download result")
        return { status: "initiated" }
      }
    }
  }
}
