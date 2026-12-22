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
| `service` | 可选，按版本和方法注册当前窗口允许调用的函数。默认不提供 Service，与 `allow` 无关。 |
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
const dpanel = createSDK({ hostOrigin: "https://panel.example", timeoutMs: 5000, serviceTimeoutMs: 30000 })
const canCopy = await dpanel.runtime.supports("clipboard.writeText")
```

`hostOrigin` 仅用于 iframe，必须是规范化的 HTTP(S) 来源，不含路径和尾部斜杠。未指定时接受直接父窗口的 HTTP(S) 来源，**这不能证明父页面是可信面板**。对可被外部站点嵌入的插件，应从可信配置固定 `hostOrigin` 或用 CSP `frame-ancestors` 限制父页面，不要向未知父页面交付敏感文件。Wujie 仅用于可信插件，不能作为隔离不可信代码的安全边界。

`await dpanel.runtime.getInfo()` 返回：

| 字段 | 含义 |
| --- | --- |
| `environment` | `iframe`、`wujie` 或 `standalone` |
| `client.language` | 当前浏览器语言，不等同于面板的 `host.locale` |
| `host` | 面板提供的 `runtime`，独立访问时不存在 |
| `capabilities` | 当前可用的下载、复制及完整 Service 方法名，如 `service.v1.getContainerList` |
| `serviceNotice` | 可选，按完整 Service 方法名记录废弃或移除信息：`{ status, reason, replacement }` |

`runtime.supports(method)` 每次读取当前能力，未知或未授权的操作返回 `false`。宿主通信失败会抛错，而不是返回 `false`。即使查询通过，实际执行仍由 Bridge 检查授权。

`await dpanel.file.download({ filename, data })` 接受不含路径、控制字符的非空文件名和 `Blob`。调用者负责编码与 MIME，SDK 不转换字节。嵌入时交给 Bridge，独立时由当前页面发起。浏览器支持不等于用户允许保存；成功只返回 `{ status: "initiated" }`，不保证保存、安装或信任。建议从用户点击事件触发。浏览器下载 URL 在 30 秒后或连接销毁时释放。

### 复制文本（自 0.2.0）

`await dpanel.clipboard.writeText(text)` 接受字符串，保留空白和换行，空字符串也会写入。iframe 和 Wujie 将文本交给面板，独立访问时由当前页面写入。只支持写入，不读取剪贴板。请勿向不可信的父页面发送敏感文本。

在用户点击事件中直接调用。执行页面需要支持 `navigator.clipboard.writeText` 的安全上下文（例如 HTTPS）。`runtime.supports` 不会预先申请浏览器权限；即使返回 `true`，浏览器仍可能因焦点、用户激活或权限策略拒绝写入。仅当浏览器确认写入后，`Promise<void>` 才成功完成。

协议版本仍为 `1`。0.1.0 的 Bridge 不声明复制能力，直接请求会返回 `UNSUPPORTED`。旧 SDK 仍可使用新版 Bridge 的下载能力。

## Service

### 插件调用和接口清单

```ts
import dpanel from "@dpanel-dev/plugin-sdk"

const method = "service.v1.getContainerList"
const info = await dpanel.runtime.getInfo()
const notice = info.serviceNotice?.[method]
if (notice) console.warn(notice.status, notice.reason, notice.replacement)
if (info.capabilities.includes(method)) {
  const result = await dpanel.service.v1.getContainerList({ image: "nginx" })
  console.log(result)
}
```

也可直接 `await dpanel.runtime.supports(method)`。使用普通脚本时将 `dpanel` 换为 `window.dpanel`。能力查询反映当前窗口的注册情况，不保证之后的请求一定成功。运行时按属性名动态生成调用，**不能通过判断函数是否存在检测能力**。

没有面板正式声明时，SDK 的默认 `PluginService` 支持按版本动态调用，参数类型为 `unknown[]`，返回 `Promise<unknown>`。读取结果字段前需要缩小类型。随包提供正式声明后，TypeScript 可推导具体方法的参数和结果。声明不决定当前窗口的权限。

| 公开方法 | 参数 | Promise 成功结果 | 状态 |
| --- | --- | --- | --- |
| `service.v1.getContainerList` | 可省略的 `{ image?: string; siteTitle?: string }`，按镜像、站点或容器筛选 | `{ list: { Id: string; Names: string[]; Image: string; State: string; Status: string }[] }` | `active`，需面板注册 |

`list` 为空表示没有匹配的容器。示例面板只返回隔离测试数据，真实实现由面板提供。独立运行时 `supports` 返回 `false`，调用抛出 `UNSUPPORTED`，不会提供示例数据。

### 面板注册与数据边界

```ts
import { createBridge, type ServiceRegistration } from "@dpanel-dev/plugin-sdk/bridge"
import { getContainerList, type PluginService } from "./plugin-service"

const service = { v1: { getContainerList } } satisfies ServiceRegistration<PluginService>
const bridge = createBridge<PluginService>({ ...option, service })
await bridge.mount()
```

- **注册即授权。** 面板按可信插件身份和当前用户选择公开函数，不要展开整个内部 Service 模块。Bridge 创建时只记录本实例显式注册的自有可枚举属性，不按函数 `name` 或任意属性路径查找。修改注册对象或 `reload()` 不会改变授权，授权变化应销毁并重建实例。
- 版本是 `v1`、`v2` 等正整数形式。方法名使用英文字母、数字、`_` 或 `$`，不以数字开头；保留 `then`、`prototype` 和 `Object.prototype` 的属性名。只接受完整标识，不接受 HTTP 地址。
- 面板负责校验业务参数、检查实时权限及返回字段可见性。只传可结构化克隆的参数与结果；类型声明不会过滤运行时数据。不要透传原始响应、站点配置、标签或登录凭据。Wujie 和同源 iframe 不能作为隔离不可信插件的安全边界。
- 面板可抛出从 `/bridge` 导入的 `DPanelError`，例如 `new DPanelError("DENIED", "无权查看容器")`。其错误码和消息对插件可见，不要放入秘密。普通异常统一返回 `FAILED`，不传递原始请求、堆栈或 `cause`。

### 版本与生命周期

版本按方法独立管理，与包版本、面板版本、协议版本无关。内部请求变化或兼容的可选参数、返回字段可留在原版本。字段删除或改名、参数类型或必填性变化、返回结构或语义变化时，为受影响的方法新增版本。面板负责旧版本适配；SDK 不提供无版本入口，不自动改用其他方法或版本。

| 注册值 | `supports` | 调用 |
| --- | --- | --- |
| 函数（`active`） | `true` | 执行该函数 |
| `{ status: "deprecated", handler, reason, replacement }` | `true` | 仍执行原 `handler` |
| `{ status: "removed", reason, replacement }` | `false` | `REMOVED`，不执行函数 |
| 未注册或旧面板不认识该方法 | `false` | `UNSUPPORTED`，不推断缺少实现还是未授权 |

`reason` 为公开原因，`replacement` 为完整的替代方法名。面板应保留移除记录供旧插件查询，直接删掉注册项只能得到 `UNSUPPORTED`。废弃时在公开声明中标注 `@deprecated`，在接口清单中记录废弃版本、原因、替代方法及计划移除版本。当前没有已废弃或移除的正式接口。

插件和 Bridge 入口均导出 `PluginService` 类型。面板维护独立公开声明，新增方法时可用 `createBridge<PluginService>(...)` 指定面板本地契约，不必等待 SDK 更新。已支持 Service 的 SDK 无须更新运行时代码即可转发新方法；编辑器提示以安装的 SDK 随包声明为准。旧 SDK（如 0.3.0）没有 `service` 入口，仍可使用原来的 runtime、file 和 clipboard；新 SDK 配旧 Bridge 时可先检测能力。

## 协议和错误

协议版本 `1`，两端必须匹配。iframe 不开启 `allow-downloads`。Bridge 校验声明的 URL 来源和当前 iframe 的窗口；插件校验直接父窗口、来源和本次连接标识。公开发现消息不含业务参数；专属 `MessagePort` 仅发往确切的插件来源。跨来源重定向不会获得端口。Wujie 通过实例专属的 `props.dpanel` 传递版本和端口，Bridge 发起的资源请求默认不携带 Cookie 或来源页。

端口请求包含 `version`、请求 `id`、`method` 和必要的 `params`；响应包含相同 `id` 和 `result` 或 `error`。复制请求的 `params` 是文本字符串，成功响应为 `result: undefined`。Service 的 `method` 为完整方法名，`params` 是按顺序排列的实参数组。Service 默认超时 `serviceTimeoutMs = 30000`，其他请求（包括能力查询）默认 `timeoutMs = 5000`，单位毫秒。SDK 忽略迟到响应，不自动重试。嵌入模式不会因宿主缺失、拒绝或超时而改为本地下载或复制。超时或关闭窗口不会撤销已提交的操作。

通过 `DPanelError.code` 判断失败，不解析提示文案：

| code | 说明 |
| --- | --- |
| `INVALID_ARGUMENT` | 配置或调用参数不合法 |
| `UNSUPPORTED` | 方法、浏览器能力或适配器不可用，例如 Wujie 未注入 Bridge |
| `DENIED` | 宿主在执行时拒绝操作，或浏览器拒绝写入剪贴板 |
| `REMOVED` | 接口已移除，原因与替代方法见 `serviceNotice` |
| `TIMEOUT` | 加载或请求超时，包括没有响应的 iframe 宿主 |
| `CLOSED` | 窗口或连接关闭 |
| `PROTOCOL` | 协议版本不兼容或响应结构异常 |
| `FAILED` | 加载、通信、清理、Service 执行、发起下载或写入剪贴板失败 |

## 兼容范围

面向现代浏览器（ES2022、`URL.canParse`、`MessageChannel`、`AbortController`、Blob URL）。包入口为 ESM，普通脚本为单文件 IIFE，无插件端运行依赖。隔离测试使用 Chrome 和 Wujie 2.1.1，未验证其他浏览器或真实面板 Service 接入。本阶段不提供文件选择、身份认证或事件订阅；运行环境信息不能用作后端身份凭证。
