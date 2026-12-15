import dpanel, { createSDK, DPanelError } from "./index.js"

Object.assign(window, { dpanel: { ...dpanel, createSDK, DPanelError } })
