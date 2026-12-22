import { canDownload } from "./download.js"
import { DPanelError, downloadMethod, writeTextMethod, type BrowserCapability } from "./protocol.js"

export function browserCapabilityList(): BrowserCapability[] {
  const list: BrowserCapability[] = []
  if (canDownload()) list.push(downloadMethod)
  if (typeof navigator.clipboard?.writeText === "function") list.push(writeTextMethod)
  return list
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
