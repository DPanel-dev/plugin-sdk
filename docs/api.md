# 接口与兼容性

## 面板：`@dpanel-dev/plugin-sdk/bridge`

`createBridge(option)` 创建一个窗口实例。面板负责选择可信插件地址、判断是否授权，并在窗口关闭时调用 `destroy()`。

| 参数 | 约定 |
| --- | --- |
| `container`、`name`、`url` | 挂载元素、插件名、HTTP(S) 入口。相对地址按面板文档解析；URL 不允许携带用户名或密码。容器高度由面板设置。 |
| `type` | `iframe` 或 `wujie`。后者同时提供 `wujie: { startApp, destroyApp }`，由面板导入自己的 Wujie 实例。 |
| `wujie.option` | 可选的原生 `RequestInit`，传给 `fetch`。默认 `credentials: "omit"`、`referrerPolicy: "no-referrer"`。`signal` 始终由 Bridge 管理。 |
| `runtime` | 面板客户端 `version`、`locale`、`theme` 为必填字符串，`serverVersion` 单独可选。只传递这些字段，不传账号、凭据或整份面板设置。 |
| `allow` | 允许的操作列表。默认 `[]`；`file.download` 授权下载，`clipboard.writeText` 授权覆盖剪贴板文本，`window.openExternal` 授权打开外链。仅向可信插件授予所需能力。变更授权需销毁并重建实例。 |
| `window` | 可选的 `WindowRegistration`，按当前插件窗口注册 `close`、`reload`、`setTitle`、`setFullscreen` 回调。注册即授权，不加入 `allow`。 |
| `ui` | 可选的 `UIRegistration`，分别注册当前窗口的[消息与通知](#消息与通知)回调。注册即授权，不加入 `allow`。 |
| `service` | 可选，按版本和方法注册当前窗口允许调用的函数。默认不提供 Service，与 `allow` 无关。 |
| `timeoutMs` | 挂载超时，默认 15000 毫秒。面板和 SDK 的超时均须为 1 至 2147483647 的整数。 |

- `await bridge.mount()`：同一实例重复调用共享加载结果。iframe 以 `load`、Wujie 以 `startApp` 完成为界，不保证插件业务已就绪、页面 HTTP 成功或 SDK 已连接。
- `bridge.updateRuntime({ locale, theme })`：部分更新。插件下次读取时获取新值，不主动推送。
- `bridge.emit(name, payload?)`：向当前窗口发送[面板事件](#面板事件)，不改变运行环境。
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
| `capabilities` | 当前可用的下载、复制、事件订阅、窗口操作、消息与通知及完整 Service 方法名，如 `event.on`、`window.setTitle`、`ui.message`、`service.v1.getContainerList` |
| `serviceNotice` | 可选，按完整 Service 方法名记录废弃或移除信息：`{ status, reason, replacement }` |

`runtime.supports(method)` 每次读取当前能力，未知或未授权的操作返回 `false`。宿主通信失败会抛错，而不是返回 `false`。即使查询通过，实际执行仍由 Bridge 检查授权。

`await dpanel.file.download({ filename, data })` 接受不含路径、控制字符的非空文件名和 `Blob`。调用者负责编码与 MIME，SDK 不转换字节。嵌入时交给 Bridge，独立时由当前页面发起。浏览器支持不等于用户允许保存；成功只返回 `{ status: "initiated" }`，不保证保存、安装或信任。建议从用户点击事件触发。浏览器下载 URL 在 30 秒后或连接销毁时释放。

### 复制文本（自 0.2.0）

`await dpanel.clipboard.writeText(text)` 接受字符串，保留空白和换行，空字符串也会写入。iframe 和 Wujie 将文本交给面板，独立访问时由当前页面写入。只支持写入，不读取剪贴板。请勿向不可信的父页面发送敏感文本。

在用户点击事件中直接调用。执行页面需要支持 `navigator.clipboard.writeText` 的安全上下文（例如 HTTPS）。`runtime.supports` 不会预先申请浏览器权限；即使返回 `true`，浏览器仍可能因焦点、用户激活或权限策略拒绝写入。仅当浏览器确认写入后，`Promise<void>` 才成功完成。

协议版本仍为 `1`。0.1.0 的 Bridge 不声明复制能力，直接请求会返回 `UNSUPPORTED`。旧 SDK 仍可使用新版 Bridge 的下载能力。

## 面板事件

事件从面板单向发送给一个插件窗口。面板决定事件名、数据、时机和接收窗口，SDK 不定义业务事件。订阅不等于获得数据权限；面板发送前须确认当前用户和插件有权接收这些字段，不发送凭据或整份内部配置。

| 接口 | 约定 |
| --- | --- |
| `bridge.emit(name, payload?): boolean` | 当前连接已订阅该名称且消息已提交给端口时返回 `true`，不表示回调执行成功。没有连接或没有该订阅时返回 `false`，不缓存、不补发。Bridge 销毁后抛出 `CLOSED`。 |
| `await dpanel.event.on(name, handler)` | 首次订阅会建立或复用连接。返回 `Promise<void>`，成功后可接收该事件。同一事件可有多个回调，重复注册同一函数只调用一次。 |
| `await dpanel.event.off(name, handler)` | 立即移除指定回调，最后一个回调移除时通知宿主取消订阅。返回 `Promise<void>`；重复取消无副作用。 |

事件名区分大小写，须为非空字符串，不能带首尾空白或控制字符。`payload` 需要支持结构化克隆，不传时回调收到 `undefined`。名称、回调或待发送数据不合法时抛出 `INVALID_ARGUMENT`。插件入口导出 `EventHandler`，参数类型为 `unknown`，按约定检查数据后再使用。

例如，面板先调用 `bridge.updateRuntime({ theme: "dark" })` 更新状态，再调用 `bridge.emit("runtime.change", { theme: "dark" })` 通知插件。插件先订阅再用 `runtime.getInfo()` 读取当前状态，不依赖历史事件。事件不跨窗口转发，页面重载、连接关闭或窗口销毁后需重新订阅。

协议版本仍为 `1`。`event.on` 和 `event.off` 的请求参数为事件名；推送消息为 `{ type: "event", version: 1, name, payload }`，不带请求 `id`，无需回复。`runtime.supports("event.on")` 只表示支持订阅机制，不保证面板会发送某个业务事件。独立访问和旧版 Bridge 不支持订阅，调用 `on` 会得到 `UNSUPPORTED`。旧 SDK 没有 `event` 入口。

## 窗口操作

面板把当前窗口的操作回调交给 Bridge，插件不能指定其他窗口。以下示例中的 `dialog` 代表宿主已有的窗口控制器，标题按纯文本展示。回调可以返回 `void` 或 `Promise<void>`；宿主拒绝操作时抛出 `DPanelError("DENIED", ...)`。只注册允许该插件使用的方法，修改授权需销毁并重建 Bridge。

```ts
const bridge = createBridge({
  ...option,
  window: {
    close: () => dialog.close(),
    reload: () => dialog.reload(),
    setTitle: title => dialog.setTitle(title),
    setFullscreen: fullscreen => dialog.setFullscreen(fullscreen)
  },
  allow: ["file.download", "clipboard.writeText", "window.openExternal"]
})
```

插件侧以下方法均返回 `Promise<void>`。用 `runtime.supports("window.方法名")` 检测。协议版本仍为 `1`，旧 Bridge 不声明窗口能力；旧 SDK 没有 `window` 入口。未注册的窗口回调返回 `UNSUPPORTED`。独立访问只支持 `openExternal`，不会关闭或刷新用户的浏览器页面。

| 方法 | 参数与效果 |
| --- | --- |
| `dpanel.window.close()` | 请求关闭当前插件窗口。 |
| `dpanel.window.reload()` | 请求刷新当前插件，不刷新面板。 |
| `dpanel.window.setTitle(title)` | 设置窗口标题，传入非空白、不含控制字符的字符串。 |
| `dpanel.window.setFullscreen(fullscreen)` | `true` 进入面板内全屏，`false` 退出。不是浏览器全屏。 |
| `dpanel.window.openExternal(url)` | 传入无用户名和密码的绝对 HTTP(S) 地址，在新标签页或窗口中发起导航。 |

关闭和刷新成功表示宿主已接受请求，不代表新页面已就绪。回调同步触发 Bridge 销毁或重载时，Bridge 在断开前先应答该请求，其他待处理请求收到 `CLOSED`。页面卸载后插件代码可能不再执行；如需保存数据，应在请求关闭或刷新前完成。异步回调等待期间连接断开也可能收到 `CLOSED`。

打开外链应在用户点击时直接调用。内嵌时由 Bridge 执行，未授权不会回退到插件本地打开。独立访问由当前页面执行。缺少用户激活、未授权或弹窗被拦截时返回 `DENIED`。新页面与原窗口断开 `opener` 关系且不发送来源地址。成功只表示已发起导航，不保证目标页面加载成功。`allow` 只控制 SDK 调用，不限制插件已有的原生链接或 `window.open()`。

## 消息与通知

插件调用 `dpanel.ui.message(option: MessageOption)` 显示简短消息，调用 `dpanel.ui.notification(option: NotificationOption)` 显示带标题的通知。两者都返回 `Promise<void>`，成功表示面板已处理展示请求，不代表用户已读或提示已关闭。

| 字段 | 约定 |
| --- | --- |
| `content` | 必填，非空白的纯文本正文。 |
| `title` | 通知必填，非空白的纯文本标题。消息不接受此字段。 |
| `type` | 可选，`info`（默认）、`success`、`warning` 或 `error`。 |
| `duration` | 可选，显示时长，单位为**秒**。省略时使用面板默认值，`0` 表示不自动关闭。允许小数，范围为 `0` 至 `2147483.647`。 |

SDK 和 Bridge 都会校验参数，字段不合法或多传字段返回 `INVALID_ARGUMENT`。用 `runtime.supports("ui.message")` 和 `runtime.supports("ui.notification")` 分别检测。独立访问、旧版 Bridge 或面板未注册对应回调时，调用返回 `UNSUPPORTED`，不回退到浏览器通知。协议版本仍为 `1`，旧 SDK 没有 `ui` 入口。

面板按窗口注册回调，以下以面板已有的 Ant Design `app` 实例为例。`pluginName` 来自面板确认的插件身份，标题和正文按纯文本展示，不解析为 HTML。

```ts
const bridge = createBridge({
  ...option,
  ui: {
    message({ type, content, duration }) {
      app.message.open({ type, content: `${pluginName}：${content}`, duration })
    },
    notification({ type, title, content, duration }) {
      app.notification[type]({ message: `${pluginName}：${title}`, description: content, duration })
    }
  }
})
```

回调收到的 `UIMessage` 和 `UINotification` 已补齐默认 `type`。Bridge 等待回调返回 `void` 或完成 `Promise<void>`；提交展示后即可返回，不要返回等待提示关闭的对象。SDK 的请求超时由 `timeoutMs` 控制（默认 5000 毫秒），与 `duration` 无关。面板拒绝时可抛出 `new DPanelError("DENIED", "不允许显示提示")`，普通异常统一返回 `FAILED`。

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
| `DENIED` | 宿主拒绝操作，或浏览器拒绝写入剪贴板、打开新窗口 |
| `REMOVED` | 接口已移除，原因与替代方法见 `serviceNotice` |
| `TIMEOUT` | 加载或请求超时，包括没有响应的 iframe 宿主 |
| `CLOSED` | 窗口或连接关闭 |
| `PROTOCOL` | 协议版本不兼容或响应结构异常 |
| `FAILED` | 加载、通信、清理、窗口操作、显示消息或通知、Service 执行、发起下载或写入剪贴板失败 |

## 兼容范围

面向现代浏览器（ES2022、`URL.canParse`、`MessageChannel`、`AbortController`、Blob URL）。包入口为 ESM，普通脚本为单文件 IIFE，无插件端运行依赖。隔离测试使用 Chrome 和 Wujie 2.1.1，未验证其他浏览器或真实面板接入。本阶段不提供文件选择或身份认证；运行环境信息不能用作后端身份凭证。
