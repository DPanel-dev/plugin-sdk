import { BrowserDownload, canDownload } from "../shared/download.js"
import {
  DPanelError, checkTimeout, downloadMethod, isRecord, readDownload, readRuntime,
  type Capability, type DownloadOption, type DownloadResult, type HostPort, type RuntimeInfo
} from "../shared/protocol.js"
import { Connection } from "./connection.js"

export interface SDKOption {
  timeoutMs?: number
  hostOrigin?: string
}

export function createSDK({ timeoutMs = 5000, hostOrigin }: SDKOption = {}) {
  checkTimeout(timeoutMs)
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
      return { environment, client, capabilities: canDownload() ? [downloadMethod] : [] }
    }
    const info = await connection.request({ method: "runtime.getInfo" }, bridge)
    if (!isRecord(info) || !Array.isArray(info.capabilities)) throw new DPanelError("PROTOCOL", "Invalid runtime info")
    const capabilities: Capability[] = info.capabilities.includes(downloadMethod) ? [downloadMethod] : []
    try {
      return { environment, client, host: readRuntime(info.host), capabilities }
    } catch (cause) {
      throw new DPanelError("PROTOCOL", "Invalid host runtime", { cause })
    }
  }

  return {
    runtime: {
      getInfo,
      async supports(method: string) {
        return (await getInfo()).capabilities.some(value => value === method)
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
