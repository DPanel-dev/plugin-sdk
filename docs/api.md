# 接口与兼容性

## 面板：`@dpanel-dev/plugin-sdk/bridge`

`createBridge(option)` 创建一个窗口实例。面板负责选择可信插件地址、判断是否授权，并在窗口关闭时调用 `destroy()`。

| 参数 | 约定 |
| --- | --- |
| `container`、`name`、`url` | 挂载元素、插件名、HTTP(S) 入口。相对地址按面板文档解析；URL 不允许携带用户名或密码。容器高度由面板设置。 |
| `type` | `iframe` 或 `wujie`。后者同时提供 `wujie: { startApp, destroyApp }`，由面板导入自己的 Wujie 实例。 |
| `wujie.option` | 可选的原生 `RequestInit`，传给 `fetch`。默认 `credentials: "omit"`、`referrerPolicy: "no-referrer"`。`signal` 始终由 Bridge 管理。 |
| `runtime` | 面板客户端 `version`、`locale`、`theme` 为必填字符串，`serverVersion` 单独可选。只传递这些字段，不传账号、凭据或整份面板设置。 |
| `allow` | 允许的操作列表。默认 `[]`；`file.download` 授权下载，`clipboard.writeText` 授权覆盖剪贴板文本。仅向可信插件授予所需能力。变更授权需销毁并重建实例。 |
| `timeoutMs` | 挂载超时，默认 15000 毫秒。面板和 SDK 的超时均须为 1 至 2147483647 的整数。 |

- `await bridge.mount()`：同一实例重复调用共享加载结果。iframe 以 `load`、Wujie 以 `startApp` 完成为界，不保证插件业务已就绪、页面 HTTP 成功或 SDK 已连接。
- `bridge.updateRuntime({ locale, theme })`：部分更新。插件下次读取时获取新值，不主动推送。
- `await bridge.reload()`：释放当前连接和挂载内容，重新加载，保留最新环境。旧端口不能作用到新实例。
- `await bridge.destroy()`：取消加载、释放端口、监听、下载临时 URL 和挂载内容。可以重复关闭，不能重新挂载已销毁的实例。

Wujie 示例：

```ts
import { startApp, destroyApp } from "wujie"
import { createBridge } from "@dpanel-dev/plugin-sdk/bridge"

const bridge = createBridge({
  type: "wujie",
  wujie: { startApp, destroyApp, option: { credentials: "same-origin" } },
  container, name, url, runtime, allow: ["file.download", "clipboard.writeText"]
})
await bridge.mount()
```

`same-origin` 允许浏览器在同源请求中携带匹配的 Cookie，不会创建登录凭据。`option` 按字段覆盖请求参数（`headers` 整体替换），作用于所有经过该实例 `fetch` 的请求，包括插件自身发起的请求。不要在此配置面板 Token 等敏感请求头。浏览器直接加载的资源和 iframe 导航不受此配置影响。

## 插件：`@dpanel-dev/plugin-sdk`

默认导出 `dpanel`。普通脚本对应 `window.dpanel`。每个插件页面使用一个实例；如需固定面板来源或修改超时，用具名导出 `createSDK`（普通脚本为 `window.dpanel.createSDK`）创建实例，替代默认实例。

```ts
import { createSDK } from "@dpanel-dev/plugin-sdk"
const dpanel = createSDK({ hostOrigin: "https://panel.example", timeoutMs: 5000 })
const canCopy = await dpanel.runtime.supports("clipboard.writeText")
```

`hostOrigin` 仅用于 iframe，必须是规范化的 HTTP(S) 来源，不含路径和尾部斜杠。未指定时接受直接父窗口的 HTTP(S) 来源，**这不能证明父页面是可信面板**。对可被外部站点嵌入的插件，应从可信配置固定 `hostOrigin` 或用 CSP `frame-ancestors` 限制父页面，不要向未知父页面交付敏感文件。Wujie 仅用于可信插件，不能作为隔离不可信代码的安全边界。

`await dpanel.runtime.getInfo()` 返回：

| 字段 | 含义 |
| --- | --- |
| `environment` | `iframe`、`wujie` 或 `standalone` |
| `client.language` | 当前浏览器语言，不等同于面板的 `host.locale` |
| `host` | 面板提供的 `runtime`，独立访问时不存在 |
| `capabilities` | 当前可用的操作：`file.download`、`clipboard.writeText` |

`runtime.supports(method)` 每次读取当前能力，未知或未授权的操作返回 `false`。宿主通信失败会抛错，而不是返回 `false`。即使查询通过，实际执行仍由 Bridge 检查授权。

`await dpanel.file.download({ filename, data })` 接受不含路径、控制字符的非空文件名和 `Blob`。调用者负责编码与 MIME，SDK 不转换字节。嵌入时交给 Bridge，独立时由当前页面发起。浏览器支持不等于用户允许保存；成功只返回 `{ status: "initiated" }`，不保证保存、安装或信任。建议从用户点击事件触发。浏览器下载 URL 在 30 秒后或连接销毁时释放。

### 复制文本（自 0.2.0）

`await dpanel.clipboard.writeText(text)` 接受字符串，保留空白和换行，空字符串也会写入。iframe 和 Wujie 将文本交给面板，独立访问时由当前页面写入。只支持写入，不读取剪贴板。请勿向不可信的父页面发送敏感文本。

在用户点击事件中直接调用。执行页面需要支持 `navigator.clipboard.writeText` 的安全上下文（例如 HTTPS）。`runtime.supports` 不会预先申请浏览器权限；即使返回 `true`，浏览器仍可能因焦点、用户激活或权限策略拒绝写入。仅当浏览器确认写入后，`Promise<void>` 才成功完成。

协议版本仍为 `1`。0.1.0 的 Bridge 不声明复制能力，直接请求会返回 `UNSUPPORTED`。旧 SDK 仍可使用新版 Bridge 的下载能力。

## 协议和错误

协议版本 `1`，两端必须匹配。iframe 不开启 `allow-downloads`。Bridge 校验声明的 URL 来源和当前 iframe 的窗口；插件校验直接父窗口、来源和本次连接标识。公开发现消息不含业务参数；专属 `MessagePort` 仅发往确切的插件来源。跨来源重定向不会获得端口。Wujie 通过实例专属的 `props.dpanel` 传递版本和端口，Bridge 发起的资源请求默认不携带 Cookie 或来源页。

端口请求包含 `version`、请求 `id`、`method` 和必要的 `params`；响应包含相同 `id` 和 `result` 或 `error`。复制请求的 `params` 是文本字符串，成功响应为 `result: undefined`。没有收到响应时，SDK 默认在 5000 毫秒后拒绝请求，忽略迟到响应，不自动重试。嵌入模式不会因宿主缺失、拒绝或超时而改为本地下载或复制。超时或关闭窗口不会撤销已交给浏览器的操作。

通过 `DPanelError.code` 判断失败，不解析提示文案：

| code | 说明 |
| --- | --- |
| `INVALID_ARGUMENT` | 配置或调用参数不合法 |
| `UNSUPPORTED` | 方法、浏览器能力或适配器不可用，例如 Wujie 未注入 Bridge |
| `DENIED` | 此窗口未获对应授权，或浏览器拒绝写入剪贴板 |
| `TIMEOUT` | 加载或请求超时，包括没有响应的 iframe 宿主 |
| `CLOSED` | 窗口或连接关闭 |
| `PROTOCOL` | 协议版本不兼容或响应结构异常 |
| `FAILED` | 加载、通信、清理、发起下载或写入剪贴板失败 |

## 兼容范围

面向现代浏览器（ES2022、`URL.canParse`、`MessageChannel`、`AbortController`、Blob URL）。包入口为 ESM，普通脚本为单文件 IIFE，无插件端运行依赖。隔离测试使用 Chrome 和 Wujie 2.1.1，未验证其他浏览器、真实面板或插件接入。本阶段不提供文件选择、身份认证、事件订阅或其他宿主操作；运行环境信息不能用作后端身份凭证。
