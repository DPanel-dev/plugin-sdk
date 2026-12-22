import { DPanelError, version, type HostPort } from "../../shared/protocol.js"

// The panel supplies its existing Wujie instance; neither entry imports Wujie.
export interface Wujie {
  option?: RequestInit
  startApp(option: {
    name: string
    url: string
    el: HTMLElement
    props: { dpanel: HostPort }
    fetch: (input: RequestInfo, init?: RequestInit) => Promise<Response>
    loadError: (url: string, cause: Error) => void
  }): Promise<unknown>
  destroyApp(name: string): Promise<void>
}

export function mountWujie(wujie: Wujie, container: HTMLElement, name: string, url: URL,
  signal: AbortSignal, port: MessagePort) {
  const { credentials = "omit", referrerPolicy = "no-referrer", ...option } = wujie.option ?? {}
  const el = document.createElement("div")
  el.style.height = "100%"
  container.append(el)
  const id = `dpanel-plugin-${name}-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`
  const load = new Promise<void>((resolve, reject) => {
    wujie.startApp({
      name: id, url: url.href, el, props: { dpanel: { version, port } },
      fetch: (input, init) => fetch(input, { ...init, ...option, credentials, referrerPolicy, signal }),
      loadError: (_, cause) => reject(new DPanelError("FAILED", "Wujie resource load failed", { cause }))
    }).then(() => resolve(), reject)
  })
  return {
    load,
    async destroy() {
      // disconnect() already closed the host end. The SDK must receive the queued close
      // message before closing its end, just as it does for an iframe.
      try {
        await wujie.destroyApp(id)
      } catch (cause) {
        throw new DPanelError("FAILED", "Wujie cleanup failed", { cause })
      } finally {
        el.remove()
      }
    }
  }
}
