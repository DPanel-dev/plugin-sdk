# DPanel Plugin SDK

DPanel 插件通过同一套接口在 iframe 和 Wujie 中调用面板 Service、读取运行环境、下载文件和复制文本。插件端不依赖 React、Vue 或 Wujie。

独立打开插件页面时，下载和复制使用浏览器能力，**不能调用面板 Service**。

```sh
npm install @dpanel-dev/plugin-sdk
```

## 插件快速上手：查询容器

插件只传查询条件，由面板执行请求并返回公开字段。插件无需知道面板内部 API 地址，也无需传入面板登录凭据。

```ts
import dpanel, { DPanelError } from "@dpanel-dev/plugin-sdk"

try {
  if (await dpanel.runtime.supports("service.v1.getContainerList")) {
    const result = await dpanel.service.v1.getContainerList({ image: "nginx" })
    console.log(result)
  } else {
    console.log("当前环境未提供容器查询")
  }
} catch (error) {
  console.error("容器查询失败", error instanceof DPanelError ? error.code : error)
}
```

`getContainerList` 可省略参数，也可传入 `image` 或 `siteTitle`。成功时 `list` 中每项包含 `Id`、`Names`、`Image`、`State` 和 `Status`。空列表表示查询成功但没有匹配项，与接口不可用或请求失败不同。

- **类型提示**：未随包提供面板声明时，SDK 使用通用类型，方法返回 `Promise<unknown>`。TypeScript 读取字段前须缩小结果类型。使用含正式声明的 SDK 后，可获得具体方法补全、参数检查和返回类型推导。两种声明不影响运行时调用。
- **能力检测**：用 `runtime.supports()` 判断当前窗口是否提供方法。SDK 动态生成调用入口，不能用函数是否存在来判断。旧面板未注册该方法时返回 `false`；通信失败会抛错。
- **版本兼容**：调用时明确指定 `v1` 等版本，不自动切换。废弃方法仍可调用，移除后直接调用会抛出 `REMOVED`。原因和替代方法见 `runtime.getInfo()` 返回的 `serviceNotice`。
- **超时**：Service 默认 30 秒，其他 SDK 请求默认 5 秒。需要调整时，用 `createSDK({ serviceTimeoutMs: 60000 })` 创建实例替代默认实例。

示例需要支持 Service 的 SDK 和已注册该方法的面板。SDK 0.3.0 不含 `service` 入口。可先运行仓库中的模拟面板体验完整流程。详见[接口清单与兼容规则](docs/api.md#service)。

## 运行示例

在仓库根目录使用 Node.js 22 和 npm：

```sh
npm ci
npm run example
```

打开终端输出的模拟面板地址，切换 iframe / Wujie，或选择独立访问。点「查询 nginx 容器」调用模拟面板；独立访问或面板 URL 带 `?deny` 时不提供查询。切换主题后点「读取环境」查看变化。点「复制 PEM」会覆盖剪贴板中的内容。`?deny` 也会拒绝下载和复制。示例只在本机回环地址监听，按 Ctrl+C 停止。

示例提供同一张隔离测试证书的 DER 和 PEM 两种下载格式。**请勿安装或信任该证书。** 点击后只提示已发起下载，不代表浏览器已保存文件。

## 面板接入：注册 Service

面板为每个插件窗口创建一个 Bridge。**Service 注册即授权**，只注册当前插件和用户可以调用的方法。`allow` 单独控制下载和复制，默认均关闭。

面板可以直接使用自己的 `PluginService` 类型检查注册方法，无需等待 SDK 发布相同的业务声明。以下示例假设面板从 `./plugin-service` 导出类型和公开函数：

```ts
import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"
import { getContainerList, type PluginService } from "./plugin-service"

const bridge = createBridge<PluginService>({
  container: document.getElementById("plugin")!,
  name: "container-demo",
  type: "iframe",
  url: "https://plugin.example/",
  runtime: { version: "demo", locale: "zh-CN", theme: "light" },
  service: { v1: { getContainerList } },
  allow: ["file.download", "clipboard.writeText"]
})
await bridge.mount()
```

面板维护 `PluginService` 公开类型和各版本实现，负责参数校验、执行权限及返回字段过滤。TypeScript 声明不会自动删除敏感字段，不能直接透传内部响应。SDK 负责通信，不替面板实现历史版本适配。

主题变化时调用 `bridge.updateRuntime({ theme: "dark" })`，关闭窗口时调用 `await bridge.destroy()`。授权变化时销毁并重建 Bridge，`reload()` 不会更新注册表。

Wujie 宿主可通过 [`wujie.option`](docs/api.md) 传入原生 `fetch` 配置。例如 `option: { credentials: "same-origin" }` 允许同源请求携带 Cookie，默认仍为 `"omit"`。

## 插件读取环境、复制和下载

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
- 本地构建默认使用 SDK 自带的 `types/plugin-service.d.ts`。指定 `PLUGIN_SERVICE_TYPES` 时优先使用对应文件；文件不存在时提示并使用默认声明。`npm pack` 会检查当前选择的声明与构建产物是否一致，切换声明后须重新构建。`tests/fixtures/` 只用于模拟面板契约。

使用面板交付的声明验证和打包：

```sh
export PLUGIN_SERVICE_TYPES=../app/types/plugin-service.d.ts
npm test
npm pack
```

## 发布到 npm

GitHub Actions 仓库变量 `PLUGIN_SERVICE_REF` 可选。未设置时使用 SDK 默认声明，面板尚未交付类型也能发布。

面板交付声明后，把 `PLUGIN_SERVICE_REF` 设为 `donknap/dpanel-app` 的完整 40 位提交 SHA。工作流使用组织 Secret `MY_GITHUB_TOKEN` 读取私有仓库，需确保该密钥对 SDK 仓库可用，并有权读取面板仓库内容。工作流从指定提交下载 `types/plugin-service.d.ts`，确认提交可访问但文件不存在时使用默认声明。提交无效、网络或权限错误、声明不兼容仍会阻止发布。实际采用的来源见工作流摘要。

[发布工作流](.github/workflows/publish.yml)在推送 `v*` 标签时自动触发，普通分支推送不发布。先同步更新 `package.json` 和 `package-lock.json` 的版本，提交并推送该提交，再为同一提交打标签。例如首版：

```sh
git tag v0.1.0
git push origin v0.1.0
```

仅接受与 `package.json` 版本一致的 `v主版本.次版本.补丁版本` 标签。若自动触发未生效，先确认没有进行中的发布且该版本尚未发布，再用 `gh workflow run publish.yml --ref v0.1.0` 指定对应的标签手动重试。不能从分支发布。

Actions 使用 Node.js 24 运行测试，再将同一份测试过的归档公开发布；发布任务不运行依赖安装或包脚本。

仅 `v0.1.0` 的发布步骤可使用 Actions Secret `NPM_TOKEN`。首版发布后，在 npm 包的 Trusted Publisher 设置中选择 GitHub Actions，填写 `DPanel-dev` / `plugin-sdk` / `publish.yml`，不填 Environment，允许 `npm publish`。后续版本仅使用 OIDC，未配置时发布会失败。验证 OIDC 生效后可撤销此仓库对首发 Token 的访问。
