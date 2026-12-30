import {
  DPanelError, checkEventName, checkTimeout, isRecord, readRuntime, uiActionList, windowActionList,
  type BrowserCapability as Capability, type HostRuntime, type UIMessage, type UINotification, type UIType
} from "../shared/protocol.js"
import type { PluginService } from "../plugin-service.js"
import { registerService, type ServiceRegistration } from "./service.js"
import { mountIframe } from "./adapter/iframe.js"
import { mountWujie, type Wujie } from "./adapter/wujie.js"
import { createConnection } from "./connection.js"

export { DPanelError }
export type { Capability, HostRuntime, PluginService, ServiceRegistration, UIMessage, UINotification, UIType, Wujie }

export interface WindowRegistration {
  close?: () => void | Promise<void>
  reload?: () => void | Promise<void>
  setTitle?: (title: string) => void | Promise<void>
  setFullscreen?: (fullscreen: boolean) => void | Promise<void>
}

export interface UIRegistration {
  message?: (option: UIMessage) => void | Promise<void>
  notification?: (option: UINotification) => void | Promise<void>
}

export type BridgeOption<T = PluginService> = {
  container: HTMLElement
  name: string
  url: string
  runtime: HostRuntime
  allow?: readonly Capability[]
  window?: WindowRegistration
  ui?: UIRegistration
  service?: ServiceRegistration<T>
  timeoutMs?: number
} & ({ type: "iframe" } | { type: "wujie"; wujie: Wujie })

function registerAction<T>(option: object, group: "window" | "ui", actionList: readonly (keyof T & string)[]): T {
  const handlerMap: T = Object.create(null)
  const registration = Object.getOwnPropertyDescriptor(option, group)?.value
  if (registration === undefined) return handlerMap
  if (!isRecord(registration)) throw new DPanelError("INVALID_ARGUMENT", `Invalid ${group} registration`)
  for (const action of actionList) {
    const handler = Object.getOwnPropertyDescriptor(registration, action)?.value
    if (handler === undefined) continue
    if (typeof handler !== "function") throw new DPanelError("INVALID_ARGUMENT", `Invalid ${group}.${action} handler`)
    handlerMap[action] = handler
  }
  return handlerMap
}

export function createBridge<T = PluginService>(option: BridgeOption<NoInfer<T>>) {
  const { container, name, timeoutMs = 15000 } = option
  checkTimeout(timeoutMs)
  if (!name?.trim() || !option.url?.trim() || !URL.canParse(option.url, document.baseURI)) {
    throw new DPanelError("INVALID_ARGUMENT", "Invalid plugin name or URL")
  }
  const url = new URL(option.url, document.baseURI)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new DPanelError("INVALID_ARGUMENT", "Expected HTTP(S) plugin URL without credentials")
  }
  if (option.type !== "iframe" && (option.type !== "wujie" || !option.wujie)) {
    throw new DPanelError("UNSUPPORTED", "Missing plugin adapter")
  }
  const allow = new Set<Capability>(Array.isArray(option.allow) ? option.allow : [])
  const windowHandler = registerAction<WindowRegistration>(option, "window", windowActionList)
  const uiHandler = registerAction<UIRegistration>(option, "ui", uiActionList)
  const service = registerService(Object.getOwnPropertyDescriptor(option, "service")?.value)
  let runtime = readRuntime(option.runtime)
  let current: ReturnType<typeof start> | undefined
  let closed = false

  function start() {
    const controller = new AbortController()
    const { signal } = controller
    const { connect, disconnect, emit } = createConnection(() => runtime, allow, service, windowHandler, uiHandler)
    let wujie: ReturnType<typeof mountWujie> | undefined
    let cleanup: Promise<void> | undefined

    function stop(reason: unknown) {
      if (!cleanup) {
        controller.abort(reason)
        disconnect()
        cleanup = wujie?.destroy() ?? Promise.resolve()
      }
      return cleanup
    }

    const abort = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
    const timer = window.setTimeout(() => controller.abort(new DPanelError("TIMEOUT", "Plugin load timed out")), timeoutMs)
    const mount = Promise.resolve().then(() => {
      signal.throwIfAborted()
      if (option.type === "iframe") return mountIframe(container, name, url, signal, connect, disconnect)
      wujie = mountWujie(option.wujie, container, name, url, signal, connect())
      return wujie.load
    })
    const load = Promise.race([mount, abort]).catch(async cause => {
      try {
        await stop(cause)
      } finally {
        if (current?.load === load) current = undefined
      }
      if (cause instanceof DPanelError) throw cause
      throw new DPanelError("FAILED", "Plugin load failed", { cause })
    }).finally(() => clearTimeout(timer))
    return { load, stop, emit }
  }

  function mount(): Promise<void> {
    if (closed) return Promise.reject(new DPanelError("CLOSED", "Bridge destroyed"))
    current ??= start()
    return current.load
  }

  async function stop() {
    const session = current
    if (!session) return
    try {
      await session.stop(new DPanelError("CLOSED", "Plugin window closed"))
    } finally {
      if (current === session) current = undefined
    }
  }

  return {
    mount,
    emit(name: string, payload?: unknown): boolean {
      if (closed) throw new DPanelError("CLOSED", "Bridge destroyed")
      checkEventName(name)
      return current?.emit(name, payload) ?? false
    },
    updateRuntime(patch: Partial<HostRuntime>) {
      if (closed) throw new DPanelError("CLOSED", "Bridge destroyed")
      runtime = readRuntime({ ...runtime, ...patch })
    },
    async reload() {
      await stop()
      await mount()
    },
    async destroy() {
      closed = true
      await stop()
    }
  }
}
