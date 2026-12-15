import { browserCapabilityList, writeClipboardText } from "../shared/browser.js"
import { BrowserDownload } from "../shared/download.js"
import {
  DPanelError, downloadMethod, isRecord, readClipboardText, readDownload, version, writeTextMethod,
  type Capability, type HostRuntime, type Result
} from "../shared/protocol.js"

export function createConnection(runtime: () => HostRuntime, allow: ReadonlySet<Capability>) {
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

  async function execute(request: Record<string, unknown>): Promise<Result> {
    if (request.version !== version) throw new DPanelError("PROTOCOL", "Unsupported protocol version")
    switch (request.method) {
      case "runtime.getInfo":
        return { host: runtime(), capabilities: browserCapabilityList().filter(method => allow.has(method)) }
      case downloadMethod:
        if (!allow.has(downloadMethod)) throw new DPanelError("DENIED", "Download not allowed")
        return download.start(readDownload(request.params))
      case writeTextMethod:
        if (!allow.has(writeTextMethod)) throw new DPanelError("DENIED", "Clipboard write not allowed")
        return writeClipboardText(readClipboardText(request.params))
      default:
        throw new DPanelError("UNSUPPORTED", "Unknown method")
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
