import { browserCapabilityList, writeClipboardText } from "../shared/browser.js"
import { BrowserDownload } from "../shared/download.js"
import {
  DPanelError, downloadMethod, isRecord, isServiceMethod, readClipboardText, readDownload, version, writeTextMethod,
  type BrowserCapability, type HostRuntime
} from "../shared/protocol.js"
import type { registerService } from "./service.js"

export function createConnection(runtime: () => HostRuntime, allow: ReadonlySet<BrowserCapability>,
  service: ReturnType<typeof registerService>) {
  const download = new BrowserDownload()
  let port: MessagePort | undefined

  function disconnect() {
    if (!port) return
    port.onmessage = null
    port.postMessage({ type: "close" })
    port.close()
    port = undefined
    download.destroy()
  }

  async function execute(request: Record<string, unknown>): Promise<unknown> {
    if (request.version !== version) throw new DPanelError("PROTOCOL", "Unsupported protocol version")
    switch (request.method) {
      case "runtime.getInfo":
        return {
          host: runtime(),
          capabilities: [...browserCapabilityList().filter(method => allow.has(method)), ...service.handlerMap.keys()],
          ...(Object.keys(service.notice).length ? { serviceNotice: service.notice } : {})
        }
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
      if (port !== port1 || !isRecord(data) || !Number.isSafeInteger(data.id)) return
      const id = data.id
      try {
        const result = await execute(data)
        if (port === port1) port1.postMessage({ id, result })
      } catch (cause) {
        if (port !== port1) return
        const error = cause instanceof DPanelError ? cause : new DPanelError("FAILED", "Host operation failed")
        port1.postMessage({ id, error: { code: error.code, message: error.message } })
      }
    }
    return port2
  }

  return { connect, disconnect }
}
