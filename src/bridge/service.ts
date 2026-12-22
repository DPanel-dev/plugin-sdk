import { DPanelError, isRecord, isServiceMethod, readServiceNotice, type ServiceMethod, type ServiceNotice } from "../shared/protocol.js"
import type { PluginService } from "../plugin-service.js"

export type ServiceRegistration<T = PluginService> = {
  [V in keyof T]?: {
    [K in keyof T[V]]?: T[V][K]
      | (ServiceNotice & { status: "deprecated"; handler: T[V][K] })
      | (ServiceNotice & { status: "removed" })
  }
}

// Snapshot each window's grants. Never resolve an incoming path against the panel's objects.
export function registerService(service: unknown = {}) {
  if (!isRecord(service)) throw new DPanelError("INVALID_ARGUMENT", "Invalid service registration")
  const handlerMap = new Map<ServiceMethod, (...args: unknown[]) => unknown>()
  const notice: Partial<Record<ServiceMethod, ServiceNotice>> = Object.create(null)
  for (const version of Object.keys(service)) {
    const group = Object.getOwnPropertyDescriptor(service, version)?.value
    if (!/^v[1-9]\d*$/.test(version) || !isRecord(group)) {
      throw new DPanelError("INVALID_ARGUMENT", "Invalid service version")
    }
    for (const name of Object.keys(group)) {
      const method = `service.${version}.${name}`
      if (!isServiceMethod(method)) throw new DPanelError("INVALID_ARGUMENT", "Invalid service name")
      let handler = Object.getOwnPropertyDescriptor(group, name)?.value
      if (isRecord(handler)) {
        const info = readServiceNotice(handler)
        notice[method] = info
        if (info.status === "removed") continue
        handler = Object.getOwnPropertyDescriptor(handler, "handler")?.value
      }
      if (typeof handler !== "function") throw new DPanelError("INVALID_ARGUMENT", "Invalid service handler")
      handlerMap.set(method, handler)
    }
  }
  return { handlerMap, notice }
}
