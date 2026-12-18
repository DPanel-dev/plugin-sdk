# DPanel Plugin SDK

一个 TypeScript 包，两个浏览器入口。面板通过 `@dpanel-dev/plugin-sdk/bridge` 加载插件，插件通过 `@dpanel-dev/plugin-sdk` 读取运行环境、发起文件下载或复制文本。插件端不依赖 React、Vue 或 Wujie，也不需要额外的 SDK 服务。

支持受限 iframe、Wujie 和独立访问。

```sh
npm install @dpanel-dev/plugin-sdk
```

## 运行示例

在仓库根目录使用 Node.js 22 和 npm：

```sh
npm ci
npm run example
```

打开终端输出的模拟面板地址，切换 iframe / Wujie，或选择独立访问。切换主题后点「读取环境」查看变化。点「复制 PEM」会覆盖剪贴板中的内容。可在面板 URL 后加 `?deny` 测试拒绝下载和复制。示例只在本机回环地址监听，按 Ctrl+C 停止。

示例提供同一张隔离测试证书的 DER 和 PEM 两种下载格式。**请勿安装或信任该证书。** 点击后只提示已发起下载，不代表浏览器已保存文件。

## 接入

面板为每个插件窗口创建一个 Bridge。下载和复制权限默认关闭，按需分别授予：

```ts
import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"

const bridge = createBridge({
  container: document.getElementById("plugin")!,
  name: "certificate-demo",
  type: "iframe",
  url: "https://plugin.example/",
  runtime: { version: "demo", locale: "zh-CN", theme: "light" },
  allow: ["file.download", "clipboard.writeText"]
})
await bridge.mount()
// 面板主题变化时
bridge.updateRuntime({ theme: "dark" })
// 窗口关闭时
await bridge.destroy()
```

Wujie 宿主可通过 [`wujie.option`](docs/api.md) 传入原生 `fetch` 配置。例如 `option: { credentials: "same-origin" }` 允许同源请求携带 Cookie，默认仍为 `"omit"`。

插件在点击事件中使用同一套接口，独立访问时直接调用浏览器能力：

```ts
import dpanel from "@dpanel-dev/plugin-sdk"

const info = await dpanel.runtime.getInfo()
console.log(info.environment, info.host?.theme)

async function copy(text: string) {
  try {
    await dpanel.clipboard.writeText(text)
    console.log("已复制")
  } catch (error) {
    console.error("复制失败", error)
  }
}

async function download(data: Blob) {
  try {
    await dpanel.file.download({ filename: "caddy-root.cer", data })
    console.log("已发起下载，请查看浏览器下载记录。")
  } catch (error) {
    console.error("无法发起下载", error)
  }
}
```

普通 HTML 可将 `dist/dpanel.js` 复制到插件静态目录，使用 `<script src="./dpanel.js"></script>` 加载后调用 `window.dpanel`。已知面板来源时，用 `createSDK({ hostOrigin })` 固定来源，详见[接口与兼容性](docs/api.md)。

## 构建与验证

- `npm run build`：生成 ESM、类型声明和普通脚本，输出到 `dist/`。
- `npm test`：构建并检查两个包入口的类型，使用本机 Chrome 和临时浏览器配置运行测试。可用 `CHROME_PATH` 指定 Chrome 可执行文件。测试需要允许回环监听和无头浏览器进程。
- [面板示例](examples/bridge/panel.js)和[插件示例](examples/sdk/plugin.js)由[示例服务器](examples/server.mjs)注入插件 URL 与公开测试证书。测试核对真实下载的文件名与每个字节，用模拟剪贴板验证复制，不操作系统信任库或系统剪贴板。

## 发布到 npm

[发布工作流](.github/workflows/publish.yml)在推送 `v*` 标签时自动触发，普通分支推送不发布。先同步更新 `package.json` 和 `package-lock.json` 的版本，提交并推送该提交，再为同一提交打标签。例如首版：

```sh
git tag v0.1.0
git push origin v0.1.0
```

仅接受与 `package.json` 版本一致的 `v主版本.次版本.补丁版本` 标签。若自动触发未生效，先确认没有进行中的发布且该版本尚未发布，再用 `gh workflow run publish.yml --ref v0.1.0` 指定对应的标签手动重试。不能从分支发布。

Actions 使用 Node.js 24 运行测试，再将同一份测试过的归档公开发布；发布任务不运行依赖安装或包脚本。

仅 `v0.1.0` 的发布步骤可使用 Actions Secret `NPM_TOKEN`。首版发布后，在 npm 包的 Trusted Publisher 设置中选择 GitHub Actions，填写 `DPanel-dev` / `plugin-sdk` / `publish.yml`，不填 Environment，允许 `npm publish`。后续版本仅使用 OIDC，未配置时发布会失败。验证 OIDC 生效后可撤销此仓库对首发 Token 的访问。
