import {
  DPanelError, channel, isErrorCode, isRecord, isServiceMethod, version,
  type HostPort, type Request
} from "../shared/protocol.js"

export type EventHandler = (payload: unknown) => void

type Subscription = {
  handlerSet: Set<EventHandler>
  pending?: Promise<void>
}

type Pending = {
  request: Request
  timer: number
  resolve: (data: unknown) => void
  reject: (reason: unknown) => void
}

export class Connection {
  private port?: MessagePort
  private sequence = 0
  private client?: string
  private readonly pending = new Map<number, Pending>()
  private readonly subscriptionMap = new Map<string, Subscription>()

  constructor(private readonly timeoutMs: number, private readonly hostOrigin?: string) {}

  private discover() {
    // No arguments or file contents are sent in the public discovery message.
    window.parent.postMessage({ channel, type: "discover", client: this.client }, this.hostOrigin ?? "*")
  }

  private readonly receive = (event: MessageEvent) => {
    const { source, origin, data, ports } = event
    if (source !== window.parent || !/^https?:\/\//.test(origin) || (this.hostOrigin && origin !== this.hostOrigin) ||
        !isRecord(data) || data.channel !== channel) return
    if (data.type === "ready") return this.discover()
    if (data.type !== "connect" || data.client !== this.client || !ports[0]) return
    this.attach(data.version, ports[0])
  }

  private attach(protocol: unknown, port: MessagePort) {
    window.removeEventListener("message", this.receive)
    if (protocol !== version) {
      port.close()
      this.close(new DPanelError("PROTOCOL", "Unsupported host protocol"))
      return
    }
    this.port = port
    port.onmessage = ({ data }) => {
      if (port !== this.port || !isRecord(data)) return
      if (data.type === "close") return this.close()
      if (data.type === "event") {
        if (data.version !== version || typeof data.name !== "string" || "id" in data || !("payload" in data)) return
        const subscription = this.subscriptionMap.get(data.name)
        // The previous subscription may still have messages in flight after off/on.
        if (!subscription || subscription.pending) return
        // A callback may add or remove listeners during dispatch.
        for (const handler of [...subscription.handlerSet]) {
          if (!subscription.handlerSet.has(handler)) continue
          try {
            handler(data.payload)
          } catch (cause) {
            reportError(cause)
          }
        }
        return
      }
      if (typeof data.id !== "number") return
      const item = this.take(data.id)
      if (!item) return
      if (isRecord(data.error) && isErrorCode(data.error.code) && typeof data.error.message === "string") {
        item.reject(new DPanelError(data.error.code, data.error.message))
      } else if ("result" in data) {
        item.resolve(data.result)
      } else {
        item.reject(new DPanelError("PROTOCOL", "Invalid response"))
      }
    }
    for (const [id, item] of this.pending) this.send(port, id, item.request)
  }

  private send(port: MessagePort, id: number, request: Request) {
    try {
      port.postMessage({ id, version, ...request })
    } catch (cause) {
      const item = this.take(id)
      if (isServiceMethod(request.method) && cause instanceof DOMException && cause.name === "DataCloneError") {
        item?.reject(new DPanelError("INVALID_ARGUMENT", "Service arguments cannot be cloned", { cause }))
      } else {
        item?.reject(new DPanelError("FAILED", "Could not send request", { cause }))
      }
    }
  }

  private take(id: number) {
    const item = this.pending.get(id)
    if (item) {
      this.pending.delete(id)
      clearTimeout(item.timer)
    }
    return item
  }

  async subscribe(name: string, handler: EventHandler, wujie?: HostPort): Promise<void> {
    const subscription = this.subscriptionMap.get(name)
    if (subscription) {
      subscription.handlerSet.add(handler)
      return subscription.pending
    }
    const entry: Subscription = { handlerSet: new Set([handler]) }
    entry.pending = this.request({ method: "event.on", params: name }, wujie).then(result => {
      if (result !== undefined) throw new DPanelError("PROTOCOL", "Invalid subscription result")
    })
    this.subscriptionMap.set(name, entry)
    try {
      await entry.pending
      entry.pending = undefined
    } catch (cause) {
      if (this.subscriptionMap.get(name) === entry) this.subscriptionMap.delete(name)
      throw cause
    }
  }

  async unsubscribe(name: string, handler: EventHandler): Promise<void> {
    const subscription = this.subscriptionMap.get(name)
    if (!subscription || !subscription.handlerSet.delete(handler) || subscription.handlerSet.size) return
    this.subscriptionMap.delete(name)
    const result = await this.request({ method: "event.off", params: name })
    if (result !== undefined) throw new DPanelError("PROTOCOL", "Invalid unsubscription result")
  }

  request(request: Request, wujie?: HostPort, timeoutMs = this.timeoutMs): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const timer = window.setTimeout(() => {
        this.take(id)?.reject(new DPanelError("TIMEOUT", "Host did not respond"))
        if (!this.pending.size && !this.port) this.close()
      }, timeoutMs)
      this.pending.set(id, { request, timer, resolve, reject })
      if (this.port) return this.send(this.port, id, request)
      if (wujie) return this.attach(wujie.version, wujie.port)
      if (!this.client) {
        this.client = crypto.getRandomValues(new Uint32Array(4)).join("-")
        window.addEventListener("message", this.receive)
        // During navigation wait for the parent to retire the previous document’s port.
        if (document.readyState === "complete") this.discover()
      }
    })
  }

  close(reason = new DPanelError("CLOSED", "Connection closed")) {
    window.removeEventListener("message", this.receive)
    this.client = undefined
    this.subscriptionMap.clear()
    if (this.port) {
      this.port.onmessage = null
      this.port.close()
      this.port = undefined
    }
    for (const id of this.pending.keys()) this.take(id)?.reject(reason)
  }
}
