const sdk = window.dpanel
const runtime = document.querySelector("#runtime")
const result = document.querySelector("#result")

async function showRuntime() {
  try {
    runtime.textContent = JSON.stringify(await sdk.runtime.getInfo(), null, 2)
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

document.querySelector("#info").onclick = showRuntime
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
showRuntime()
