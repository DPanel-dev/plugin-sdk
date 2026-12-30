import { canDownload } from "./download.js"
import { DPanelError, downloadMethod, openExternalMethod, writeTextMethod, type BrowserCapability } from "./protocol.js"

export function browserCapabilityList(): BrowserCapability[] {
  const list: BrowserCapability[] = []
  if (canDownload()) list.push(downloadMethod)
  if (typeof navigator.clipboard?.writeText === "function") list.push(writeTextMethod)
  if (typeof window.open === "function") list.push(openExternalMethod)
  return list
}

export function openExternal(url: string): void {
  if (typeof window.open !== "function") throw new DPanelError("UNSUPPORTED", "Window opening unavailable")
  if (navigator.userActivation && !navigator.userActivation.isActive) {
    throw new DPanelError("DENIED", "Opening a window requires user activation")
  }
  // Opening the destination with noopener returns null even on success. Detach the
  // empty window before navigating so a blocked popup remains distinguishable.
  let popup: Window | null = null
  try {
    popup = window.open("about:blank", "_blank")
    if (!popup || popup.closed) throw new DPanelError("DENIED", "Popup blocked")
    popup.opener = null
    const link = popup.document.createElement("a")
    link.href = url
    link.rel = "noreferrer noopener"
    link.click()
  } catch (cause) {
    popup?.close()
    if (cause instanceof DPanelError) throw cause
    throw new DPanelError("FAILED", "Could not open external URL", { cause })
  }
}

export async function writeClipboardText(text: string): Promise<void> {
  if (typeof navigator.clipboard?.writeText !== "function") {
    throw new DPanelError("UNSUPPORTED", "Clipboard write unavailable")
  }
  try {
    await navigator.clipboard.writeText(text)
  } catch (cause) {
    if (cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError")) {
      throw new DPanelError("DENIED", "Clipboard write denied", { cause })
    }
    throw new DPanelError("FAILED", "Could not write clipboard text", { cause })
  }
}
