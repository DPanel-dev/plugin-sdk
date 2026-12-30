const sdk = window.dpanel
const runtime = document.querySelector("#runtime")
const result = document.querySelector("#result")

async function showRuntime() {
  try {
    const info = await sdk.runtime.getInfo()
    runtime.textContent = JSON.stringify(info, null, 2)
    if (info.host) document.body.style.colorScheme = info.host.theme
  } catch (error) {
    runtime.textContent = `${error.code}: ${error.message}`
  }
}

async function download(der) {
  try {
    const pem = SAMPLE_PEM
    const content = der
      ? Uint8Array.from(atob(pem.split("-----")[2]), char => char.charCodeAt(0))
      : pem
    await sdk.file.download({
      filename: der ? "caddy-root.cer" : "caddy-root.crt",
      data: new Blob([content], { type: der ? "application/x-x509-ca-cert" : "application/x-pem-file" })
    })
    result.textContent = "已发起下载，请查看浏览器下载记录。"
  } catch (error) {
    result.textContent = `${error.code}: ${error.message}`
  }
}

function bindAction(actionMap, successMessage) {
  for (const [id, action] of Object.entries(actionMap)) {
    document.getElementById(id).onclick = async () => {
      try {
        await action()
        result.textContent = successMessage
      } catch (error) {
        result.textContent = `${error.code}: ${error.message}`
      }
    }
  }
}

document.querySelector("#info").onclick = showRuntime
bindAction({
  "ui-message": () => sdk.ui.message({ content: "这是一条示例消息。" }),
  "ui-notification": () => sdk.ui.notification({ type: "success", title: "示例通知", content: "面板已收到插件通知。", duration: 5 })
}, "已发送到面板。")
bindAction({
  "set-title": () => sdk.window.setTitle("证书下载"),
  fullscreen: () => sdk.window.setFullscreen(true),
  restore: () => sdk.window.setFullscreen(false),
  "reload-window": () => sdk.window.reload(),
  "close-window": () => sdk.window.close(),
  external: () => sdk.window.openExternal(new URL(".", location.href).href)
}, "已发起窗口操作。")
document.querySelector("#container-list").onclick = async () => {
  try {
    if (!await sdk.runtime.supports("service.v1.getContainerList")) {
      result.textContent = "当前环境未提供容器查询。"
      return
    }
    const { list } = await sdk.service.v1.getContainerList({ image: "nginx" })
    result.textContent = JSON.stringify(list)
  } catch (error) {
    result.textContent = `${error.code}: ${error.message}`
  }
}
document.querySelector("#der").onclick = () => download(true)
document.querySelector("#pem").onclick = () => download(false)
document.querySelector("#copy").onclick = async () => {
  result.textContent = "正在复制…"
  try {
    await sdk.clipboard.writeText(SAMPLE_PEM)
    result.textContent = "已复制 PEM。"
  } catch (error) {
    result.textContent = `${error.code}: ${error.message}`
  }
}
async function start() {
  try {
    if (await sdk.runtime.supports("event.on")) await sdk.event.on("runtime.change", showRuntime)
  } catch (error) {
    result.textContent = `${error.code}: ${error.message}`
  }
  // Read the latest state after subscribing; earlier events are not replayed.
  await showRuntime()
}
start()
