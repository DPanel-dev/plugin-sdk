import { browserCapabilityList, openExternal, writeClipboardText } from "../shared/browser.js"
import { BrowserDownload } from "../shared/download.js"
import {
  DPanelError, checkEventName, downloadMethod, eventMethodList, isRecord, isServiceMethod, readClipboardText,
  readDownload, readUIRequest, uiActionList, version, writeTextMethod, type EventMessage,
  openExternalMethod, readWindowRequest, windowActionList, type BrowserCapability, type HostRuntime, type WindowRequest
} from "../shared/protocol.js"
import type { UIRegistration, WindowRegistration } from "./index.js"
import type { registerService } from "./service.js"

export function createConnection(runtime: () => HostRuntime, allow: ReadonlySet<BrowserCapability>,
  service: ReturnType<typeof registerService>, windowHandler: WindowRegistration, uiHandler: UIRegistration) {
  const download = new BrowserDownload()
  const eventNameSet = new Set<string>()
  const windowCapabilityList = windowActionList.filter(action => windowHandler[action]).map(action => `window.${action}`)
  const uiCapabilityList = uiActionList.filter(action => uiHandler[action]).map(action => `ui.${action}`)
  let port: MessagePort | undefined
  let lifecycleRequestId: number | undefined

  function disconnect() {
    if (!port) return
    eventNameSet.clear()
    port.onmessage = null
    // A close/reload handler can synchronously tear down its own channel. Acknowledge
    // that request before retiring the port, not other pending operations.
    if (lifecycleRequestId !== undefined) port.postMessage({ id: lifecycleRequestId, result: undefined })
    port.postMessage({ type: "close" })
    port.close()
    port = undefined
    download.destroy()
  }

  function emit(name: string, payload: unknown): boolean {
    if (!port || !eventNameSet.has(name)) return false
    try {
      port.postMessage({ type: "event", version, name, payload } satisfies EventMessage)
      return true
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "DataCloneError") {
        throw new DPanelError("INVALID_ARGUMENT", "Event payload cannot be cloned", { cause })
      }
      throw new DPanelError("FAILED", "Could not send event", { cause })
    }
  }

  async function executeWindow(action: WindowRequest, id: number): Promise<void> {
    switch (action.method) {
      case openExternalMethod:
        if (!allow.has(openExternalMethod)) throw new DPanelError("DENIED", "Opening external URLs not allowed")
        return openExternal(action.params)
      case "window.setTitle":
        if (!windowHandler.setTitle) break
        await windowHandler.setTitle(action.params)
        return
      case "window.setFullscreen":
        if (!windowHandler.setFullscreen) break
        await windowHandler.setFullscreen(action.params)
        return
      case "window.close":
      case "window.reload": {
        const handler = action.method === "window.close" ? windowHandler.close : windowHandler.reload
        if (!handler) break
        let completion
        lifecycleRequestId = id
        try {
          completion = handler()
        } finally {
          lifecycleRequestId = undefined
        }
        await completion
        return
      }
    }
    throw new DPanelError("UNSUPPORTED", "Window action not registered")
  }

  async function execute(request: Record<string, unknown>, id: number): Promise<unknown> {
    if (request.version !== version) throw new DPanelError("PROTOCOL", "Unsupported protocol version")
    if (typeof request.method === "string" && request.method.startsWith("window.")) {
      return executeWindow(readWindowRequest(request.method, request.params), id)
    }
    switch (request.method) {
      case "runtime.getInfo":
        return {
          host: runtime(),
          capabilities: [
            ...browserCapabilityList().filter(method => allow.has(method)), ...windowCapabilityList,
            ...eventMethodList, ...uiCapabilityList, ...service.handlerMap.keys()
          ],
          ...(Object.keys(service.notice).length ? { serviceNotice: service.notice } : {})
        }
      case "ui.message":
      case "ui.notification": {
        const action = readUIRequest(request.method, request.params)
        if (action.method === "ui.message") {
          if (!uiHandler.message) throw new DPanelError("UNSUPPORTED", "Message not registered")
          await uiHandler.message(action.params)
        } else {
          if (!uiHandler.notification) throw new DPanelError("UNSUPPORTED", "Notification not registered")
          await uiHandler.notification(action.params)
        }
        return
      }
      case "event.on":
      case "event.off":
        checkEventName(request.params)
        if (request.method === "event.on") eventNameSet.add(request.params)
        else eventNameSet.delete(request.params)
        return
      case downloadMethod:
        if (!allow.has(downloadMethod)) throw new DPanelError("DENIED", "Download not allowed")
        return download.start(readDownload(request.params))
      case writeTextMethod:
        if (!allow.has(writeTextMethod)) throw new DPanelError("DENIED", "Clipboard write not allowed")
        return writeClipboardText(readClipboardText(request.params))
      default: {
        const { method, params } = request
        if (!isServiceMethod(method)) throw new DPanelError("UNSUPPORTED", "Unknown method")
        const notice = service.notice[method]
        if (notice?.status === "removed") {
          throw new DPanelError("REMOVED", `${notice.reason} (${notice.replacement})`)
        }
        const handler = service.handlerMap.get(method)
        if (!handler) throw new DPanelError("UNSUPPORTED", "Service not registered")
        if (!Array.isArray(params)) throw new DPanelError("INVALID_ARGUMENT", "Expected service arguments")
        return handler(...params)
      }
    }
  }

  function connect() {
    disconnect()
    const { port1, port2 } = new MessageChannel()
    port = port1
    port1.onmessage = async ({ data }) => {
      if (port !== port1 || !isRecord(data) || typeof data.id !== "number" || !Number.isSafeInteger(data.id)) return
      const id = data.id
      try {
        const result = await execute(data, id)
        if (port === port1) port1.postMessage({ id, result })
      } catch (cause) {
        if (port !== port1) return
        const error = cause instanceof DPanelError ? cause : new DPanelError("FAILED", "Host operation failed")
        port1.postMessage({ id, error: { code: error.code, message: error.message } })
      }
    }
    return port2
  }

  return { connect, disconnect, emit }
}
