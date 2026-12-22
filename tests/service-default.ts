import dpanel, { createSDK } from "@dpanel-dev/plugin-sdk"
import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"
import { option } from "./entry.js"

const sdk = createSDK({ serviceTimeoutMs: 10000 })
const result = await sdk.service.v1.getContainerList({ image: "nginx" })
// @ts-expect-error Without the app contract the SDK cannot promise any result fields.
result.list
const query: Promise<unknown> = dpanel.service.v2.query("nginx", 2)
// @ts-expect-error The default contract must not provide an unversioned call.
dpanel.service.query()
createBridge({ ...option, service: { v2: { query: async (...args) => args } } })
