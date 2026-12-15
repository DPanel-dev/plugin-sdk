import { channel, isRecord, version } from "../../shared/protocol.js"

export function mountIframe(container: HTMLElement, name: string, url: URL, signal: AbortSignal,
  connect: () => MessagePort, disconnect: () => void) {
  return new Promise<void>((resolve, reject) => {
    const frame = document.createElement("iframe")
    frame.title = name
    frame.src = url.href
    frame.referrerPolicy = "no-referrer"
    frame.sandbox.add("allow-forms", "allow-scripts", "allow-same-origin", "allow-popups", "allow-popups-to-escape-sandbox")
    frame.style.cssText = "display:block;border:0;width:100%;height:100%"
    let loaded = false
    let client: string | undefined
    // Reloading inside the same frame retains the WindowProxy, but not its port.
    frame.addEventListener("load", () => {
      disconnect()
      loaded = true
      client = undefined
      frame.contentWindow?.postMessage({ channel, type: "ready" }, url.origin)
      resolve()
    }, { signal })
    window.addEventListener("message", ({ source, origin, data }) => {
      if (!loaded || !frame.contentWindow || source !== frame.contentWindow || origin !== url.origin ||
          !isRecord(data) || data.channel !== channel || data.type !== "discover" ||
          typeof data.client !== "string" || !data.client || data.client === client) return
      client = data.client
      const port = connect()
      frame.contentWindow.postMessage({ channel, version, type: "connect", client }, origin, [port])
    }, { signal })
    signal.addEventListener("abort", () => {
      frame.remove()
      reject(signal.reason)
    }, { once: true })
    container.append(frame)
  })
}
