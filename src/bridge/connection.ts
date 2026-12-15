import { BrowserDownload, canDownload } from "../shared/download.js"
import {
  DPanelError, downloadMethod, isRecord, readDownload, version, type HostRuntime, type Result
} from "../shared/protocol.js"

export function createConnection(runtime: () => HostRuntime, allowDownload: boolean) {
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

  function execute(request: Record<string, unknown>): Result {
    if (request.version !== version) throw new DPanelError("PROTOCOL", "Unsupported protocol version")
    switch (request.method) {
      case "runtime.getInfo":
        return { host: runtime(), capabilities: allowDownload && canDownload() ? [downloadMethod] : [] }
      case downloadMethod:
        if (!allowDownload) throw new DPanelError("DENIED", "Download not allowed")
        return download.start(readDownload(request.params))
      default:
        throw new DPanelError("UNSUPPORTED", "Unknown method")
    }
  }

  function connect() {
    disconnect()
    const { port1, port2 } = new MessageChannel()
    port = port1
    port1.onmessage = ({ data }) => {
      if (port !== port1 || !isRecord(data) || !Number.isSafeInteger(data.id)) return
      const id = data.id
      try {
        port1.postMessage({ id, result: execute(data) })
      } catch (cause) {
        const error = cause instanceof DPanelError ? cause : new DPanelError("FAILED", "Host operation failed")
        port1.postMessage({ id, error: { code: error.code, message: error.message } })
      }
    }
    return port2
  }

  return { connect, disconnect }
}
