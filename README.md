# DPanel Plugin SDK

一个 TypeScript 包，面向 DPanel 面板和插件开发者。它是随页面加载的库，不需要另起服务。

**当前是目录骨架，尚未实现 API，也未发布 npm 包。** 以下为设计目标，不是可运行示例。

| 使用方 | 计划入口 | 职责 |
| --- | --- | --- |
| 面板 | `@dpanel/plugin-sdk/bridge` | 按窗口创建 Bridge 实例，管理 iframe 或 Wujie 的加载、通信、刷新和销毁，接入面板提供的数据与操作。 |
| 插件 | `@dpanel/plugin-sdk` | 通过统一接口使用宿主能力，独立运行时使用可用的浏览器能力。 |

## 目录

- `src/bridge/adapter/`：不同加载方式的适配。
- `src/sdk/`：`runtime`、`auth`、`permission`、`window`、`ui`、`file`、`clipboard`、`storage`、`event`。
- `src/shared/`：两端共用的协议与类型。
- `examples/bridge/` 和 `examples/sdk/`：面板和插件示例预留目录。
- `docs/`、`tests/`：文档和测试预留目录。

插件端不依赖面板框架。宿主能力不可用时应明确告知调用方。面板登录凭据不交给插件，前端返回的用户信息不能作为插件后端的身份凭证。
