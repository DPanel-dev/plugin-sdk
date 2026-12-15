import { DPanelError, type DownloadOption, type DownloadResult } from "./protocol.js"

export function canDownload() {
  return typeof URL.createObjectURL === "function" && "download" in HTMLAnchorElement.prototype
}

export class BrowserDownload {
  private readonly timerMap = new Map<string, number>()

  start({ filename, data }: DownloadOption): DownloadResult {
    if (!canDownload()) throw new DPanelError("UNSUPPORTED", "Browser download unavailable")
    const link = document.createElement("a")
    link.download = filename
    try {
      const url = URL.createObjectURL(data)
      link.href = url
      link.click()
      // Browsers may consume the URL after click() returns.
      this.timerMap.set(url, window.setTimeout(() => this.release(url), 30000))
      return { status: "initiated" }
    } catch (cause) {
      if (link.href) URL.revokeObjectURL(link.href)
      throw new DPanelError("FAILED", "Could not initiate download", { cause })
    }
  }

  private release(url: string) {
    clearTimeout(this.timerMap.get(url))
    this.timerMap.delete(url)
    URL.revokeObjectURL(url)
  }

  destroy() {
    for (const url of this.timerMap.keys()) this.release(url)
  }
}
