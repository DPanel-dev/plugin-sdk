import dpanel, { createSDK, type PluginService } from "@dpanel-dev/plugin-sdk"
import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"
import { option } from "./entry.js"

const service: PluginService["v1"]["getContainerList"] = async option => {
  option?.image?.trim()
  return { list: [] }
}
createBridge({ ...option, service: { v1: { getContainerList: service } } })
const container = await createSDK({ serviceTimeoutMs: 10000 }).service.v1.getContainerList({ image: "nginx" })
const id: string = container.list[0].Id
// @ts-expect-error The public declaration must not expose internal site configuration.
container.siteList
// @ts-expect-error The request must not lose its parameter type.
dpanel.service.v1.getContainerList({ image: 1 })
// @ts-expect-error Host results must match the same declaration.
createBridge({ ...option, service: { v1: { getContainerList: async () => ({ raw: true }) } } })
