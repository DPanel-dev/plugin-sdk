import assert from "node:assert/strict"
import { X509Certificate } from "node:crypto"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { startExample } from "../examples/server.mjs"

async function bundlePackage(name, globalName) {
  const result = await build({
    stdin: { contents: `import * as api from "${name}"; window.${globalName} = api`, resolveDir: process.cwd() },
    bundle: true, write: false, metafile: true
  })
  for (const path of Object.keys(result.metafile.inputs)) {
    assert.doesNotMatch(path, /node_modules/)
    if (globalName === "pluginPackage") assert.doesNotMatch(path, /bridge\//)
  }
  return result.outputFiles[0].text
}
const sdkBundle = await bundlePackage("@dpanel-dev/plugin-sdk", "pluginPackage")
const bridgeBundle = await bundlePackage("@dpanel-dev/plugin-sdk/bridge", "panelPackage")
const pem = await readFile("examples/sdk/sample.pem")
const der = new X509Certificate(pem).raw
let browser, example
before(async () => {
  example = await startExample()
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" })
})
after(async () => {
  await browser?.close()
  example?.close()
})

async function open(t, url, init) {
  const page = await browser.newPage({ acceptDownloads: true })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", error => errors.push(error.stack))
  t.after(() => assert.deepEqual(errors, []))
  if (init) await page.addInitScript(init)
  await page.goto(url)
  return page
}

for (const type of ["iframe", "wujie", "standalone"]) {
  test(`${type}: runtime and real DER/PEM downloads`, async t => {
    const embedded = type !== "standalone"
    const page = await open(t, embedded ? `${example.panel}?type=${type}` : example.plugin)
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    if (type === "iframe") {
      assert.doesNotMatch(await page.locator("#container iframe").getAttribute("sandbox"), /allow-downloads/)
    }
    await plugin.getByText(`"environment": "${type}"`, { exact: false }).waitFor()
    const readInfo = async () => JSON.parse(await plugin.locator("#runtime").textContent())
    const info = await readInfo()
    assert.deepEqual(info.capabilities, ["file.download", "clipboard.writeText", "window.openExternal", ...(embedded ? [
      "window.close", "window.reload", "window.setTitle", "window.setFullscreen", "event.on", "event.off",
      "ui.message", "ui.notification", "service.v1.getContainerList"
    ] : [])])
    assert.ok(info.client.language)
    if (embedded) {
      assert.deepEqual(info.host, { version: "demo", locale: "zh-CN", theme: "light" })
      await page.click("#theme")
      await plugin.getByText('"theme": "dark"', { exact: false }).waitFor()
      await plugin.locator("#info").click()
      assert.equal((await readInfo()).host.theme, "dark")
    } else assert.equal(info.host, undefined)

    for (const [id, filename, data] of [["der", "caddy-root.cer", der], ["pem", "caddy-root.crt", pem]]) {
      const [file] = await Promise.all([page.waitForEvent("download"), plugin.locator(`#${id}`).click()])
      assert.equal(file.suggestedFilename(), filename)
      assert.deepEqual(await readFile(await file.path()), data)
      await plugin.getByText("已发起下载", { exact: false }).waitFor()
    }
    if (embedded) {
      await page.click("#reload")
      await page.getByText("已加载", { exact: true }).waitFor()
      await plugin.getByText('"theme": "dark"', { exact: false }).waitFor()
      await page.click("#destroy")
      await page.getByText("已关闭").waitFor()
      assert.equal(await page.locator("#container > *").count(), 0)
    }
  })

  test(`${type}: UI is rendered by the panel only`, async t => {
    const page = await open(t, type === "standalone" ? example.plugin : `${example.panel}?type=${type}`)
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    await plugin.getByText(`"environment": "${type}"`, { exact: false }).waitFor()
    await plugin.locator("#ui-message").click()
    if (type === "standalone") {
      await plugin.getByText("UNSUPPORTED:", { exact: false }).waitFor()
      assert.equal(await page.evaluate(() => window.dpanel.ui.notification({ title: "A", content: "B" }).catch(e => e.code)), "UNSUPPORTED")
      return
    }
    await page.locator('#feedback[data-type="info"] #content').filter({ hasText: "这是一条示例消息。" }).waitFor()
    await plugin.locator("#ui-notification").click()
    await page.locator('#feedback[data-type="success"] #source').filter({ hasText: "示例插件 · 示例通知" }).waitFor()
    assert.equal(await page.locator("#content").textContent(), "面板已收到插件通知。")
    await page.click("#dismiss")
    await page.locator("#feedback").waitFor({ state: "hidden" })
    if (type === "iframe") {
      await plugin.locator("body").evaluate(() => window.dpanel.ui.message({ content: "<b>text</b>", duration: 0 }))
      assert.equal(await page.locator("#content").textContent(), "<b>text</b>")
      assert.equal(await page.locator("#content b").count(), 0)
    }
  })

  test(`${type}: a click opens a real external page without opener or referrer`, async t => {
    const page = await open(t, type === "standalone" ? example.plugin : `${example.panel}?type=${type}`)
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    await plugin.getByText('"window.openExternal"', { exact: false }).waitFor()
    const [popup] = await Promise.all([page.waitForEvent("popup"), plugin.locator("#external").click()])
    await popup.waitForURL(example.plugin, { timeout: 5000 })
    assert.deepEqual(await popup.evaluate(() => [window.opener === null, document.referrer]), [true, ""])
    await popup.close()
    await plugin.getByText("已发起窗口操作。").waitFor()
    if (type === "standalone") {
      await plugin.locator("#close-window").click()
      await plugin.getByText("UNSUPPORTED:", { exact: false }).waitFor()
    }
  })

  test(`${type}: script Service calls use only the panel's public result`, async t => {
    const page = await open(t, type === "standalone" ? example.plugin : `${example.panel}?type=${type}`)
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    await plugin.getByText(`"environment": "${type}"`, { exact: false }).waitFor()
    await plugin.locator("#container-list").click()
    if (type === "standalone") {
      await plugin.getByText("当前环境未提供容器查询。").waitFor()
      assert.equal(await page.evaluate(() => window.dpanel.service.v1.getContainerList().catch(e => e.code)), "UNSUPPORTED")
    } else {
      await plugin.locator("#result").filter({ hasText: "nginx:alpine" }).waitFor()
      assert.deepEqual(JSON.parse(await plugin.locator("#result").textContent()), [
        { Id: "demo", Names: ["/web"], Image: "nginx:alpine", State: "running", Status: "Up" }
      ])
    }
  })

  test(`${type}: copy waits for the top window's clipboard and preserves PEM text`, async t => {
    const url = type === "standalone" ? example.plugin : `${example.panel}?type=${type}`
    const page = await open(t, url, () => {
      // Do not replace the user's system clipboard during tests.
      Object.defineProperty(navigator, "clipboard", { value: window === window.top ? {
        writeText(text) {
          window.copyText = text
          return new Promise(resolve => { window.finishCopy = resolve })
        }
      } : undefined })
    })
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    await plugin.getByText('"clipboard.writeText"', { exact: false }).waitFor()
    await plugin.locator("#copy").click()
    await page.waitForFunction(() => window.finishCopy !== undefined)
    assert.equal(await page.evaluate(() => window.copyText), pem.toString())
    assert.equal(await plugin.locator("#result").textContent(), "正在复制…")
    await page.evaluate(() => window.finishCopy())
    await plugin.getByText("已复制 PEM。").waitFor()
  })
}

for (const type of ["iframe", "wujie"]) {
  test(`${type}: plugin controls its host window and reloads into a fresh session`, async t => {
    const page = await open(t, `${example.panel}?type=${type}`)
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    await plugin.getByText('"window.close"', { exact: false }).waitFor()
    await plugin.locator("#set-title").click()
    await page.locator("#title").filter({ hasText: "证书下载" }).waitFor()
    await plugin.locator("#fullscreen").click()
    await page.waitForFunction(() => document.querySelector("#container").style.position === "fixed")
    await plugin.locator("#restore").click()
    await page.waitForFunction(() => !document.querySelector("#container").style.position)
    await page.click("#theme")
    await plugin.getByText('"theme": "dark"', { exact: false }).waitFor()
    await plugin.locator("#runtime").evaluate(node => { node.textContent = "" })
    await plugin.locator("#reload-window").click()
    await plugin.getByText('"theme": "dark"', { exact: false }).waitFor()
    await plugin.locator("#close-window").click()
    await page.getByText("已关闭", { exact: true }).waitFor()
    assert.equal(await page.locator("#container > *").count(), 0)
  })
}

test("UI: per-window registration, defaults, raw validation and callback errors", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async url => {
    const { createBridge, DPanelError } = window.panelPackage
    const calls = []
    let port
    const ui = Object.assign(Object.create({ notification() { calls.push("inherited") } }), {
      async message(option) {
        if (option.type === "warning") throw new DPanelError("DENIED", "Not allowed")
        if (option.type === "error") throw new Error("internal panel detail")
        calls.push(option)
      }
    })
    const bridge = createBridge({
      type: "wujie", name: "ui", container: document.body, url, ui,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { window.$wujie = { props }; port = props.dpanel.port }, async destroyApp() {} }
    })
    ui.message = () => calls.push("changed")
    ui.notification = () => calls.push("late")
    await bridge.mount()
    const raw = (method, params) => new Promise(resolve => {
      port.onmessage = ({ data }) => resolve(data.error?.code ?? data.result)
      port.postMessage({ id: 1, version: 1, method, params })
    })
    const invalid = []
    for (const params of [null, [], {}, { content: "  " }, { content: {} }, { content: "x", type: "loading" },
      { content: "x", title: "no" }, { content: "x", html: "no" }, ...[-1, NaN, Infinity, "2", null, 2147484].map(duration => ({ content: "x", duration }))]) {
      invalid.push(await raw("ui.message", params))
    }
    invalid.push(await raw("ui.notification", { title: " ", content: "x" }))
    await raw("ui.message", { content: "plain" })
    const sdk = window.pluginPackage.default
    const support = await Promise.all([sdk.runtime.supports("ui.message"), sdk.runtime.supports("ui.notification")])
    await sdk.ui.message({ type: "success", content: "saved", duration: 1.5 })
    const errors = []
    for (const call of [() => sdk.ui.notification({ title: "Test", content: "x" }), () => sdk.ui.notification({ content: "x" }),
      () => sdk.ui.message({ content: "x", type: "warning" }), () => sdk.ui.message({ content: "x", type: "error" })]) {
      await call().catch(e => errors.push([e.code, e.message]))
    }
    await bridge.destroy()
    return { support, invalid, calls, errors }
  }, example.plugin)
  assert.deepEqual(report.support, [true, false])
  assert.deepEqual(report.invalid, Array(15).fill("INVALID_ARGUMENT"))
  assert.deepEqual(report.calls, [{ type: "info", content: "plain" }, { type: "success", content: "saved", duration: 1.5 }])
  assert.deepEqual(report.errors.map(([code]) => code), ["UNSUPPORTED", "INVALID_ARGUMENT", "DENIED", "FAILED"])
  assert.doesNotMatch(JSON.stringify(report.errors), /internal panel detail/)
})

test("npm entry: external URL validation and popup rejection", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async () => {
    let count = 0
    window.open = () => { count++; return null }
    const api = window.pluginPackage.default.window
    const invalid = await Promise.all(["javascript:alert(1)", "data:text/plain,x", "file:///etc", "/path", "//host",
      "https://user:secret@example.com/", "https://a\nb/", 123].map(url => api.openExternal(url).catch(e => e.code)))
    return { invalid, blocked: await api.openExternal("https://example.com").catch(e => e.code), count }
  })
  assert.deepEqual(report, { invalid: Array(8).fill("INVALID_ARGUMENT"), blocked: "DENIED", count: 1 })
})

test("Bridge: validates raw window messages and snapshots only registered actions", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  const report = await page.evaluate(async url => {
    let port
    const calls = []
    const registration = Object.assign(Object.create({ close() { calls.push("inherited") } }), {
      setTitle(title) { calls.push(title) },
      setFullscreen() { throw new Error("internal detail") }
    })
    const bridge = window.panelPackage.createBridge({
      type: "wujie", container: document.body, name: "window", url, window: registration,
      runtime: { version: "demo", locale: "en", theme: "light" }, allow: ["window.openExternal"],
      wujie: { async startApp({ props }) { port = props.dpanel.port }, async destroyApp() {} }
    })
    registration.reload = () => calls.push("late")
    registration.setTitle = () => calls.push("changed")
    await bridge.mount()
    const call = (method, params) => new Promise(resolve => {
      port.onmessage = ({ data }) => resolve(data.error ?? data.result)
      port.postMessage({ version: 1, id: 1, method, params })
    })
    const { capabilities } = await call("runtime.getInfo")
    const errors = []
    for (const [method, params] of [["close"], ["reload"], ["constructor"], ["reload", 1], ["setTitle", "  "],
      ["setTitle", "a\nb"], ["setFullscreen", "false"], ["openExternal", "javascript:void(0)"],
      ["openExternal", "https://user:password@host/"], ["setFullscreen", true]]) {
      errors.push(await call(`window.${method}`, params))
    }
    await call("window.setTitle", "Demo")
    await bridge.destroy()
    return { calls, capabilities, errors }
  }, example.plugin)
  assert.deepEqual(report.calls, ["Demo"])
  assert.deepEqual(report.capabilities, ["window.openExternal", "window.setTitle", "window.setFullscreen", "event.on", "event.off"])
  assert.deepEqual(report.errors.map(error => error.code), [
    ...Array(3).fill("UNSUPPORTED"), ...Array(6).fill("INVALID_ARGUMENT"), "FAILED"
  ])
  assert.doesNotMatch(JSON.stringify(report.errors), /internal detail/)
})

test("Bridge: only the initiating lifecycle request is acknowledged on synchronous teardown", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const result = await page.evaluate(async url => {
    let finishTitle
    const bridge = window.panelPackage.createBridge({
      type: "wujie", container: document.body, name: "window", url,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { window.$wujie = { props } }, async destroyApp() {} },
      window: {
        close: () => bridge.destroy(), reload: () => bridge.reload(),
        setTitle: () => new Promise(resolve => { finishTitle = resolve })
      }
    })
    await bridge.mount()
    const result = []
    for (const action of ["reload", "close"]) {
      const api = window.pluginPackage.createSDK({ timeoutMs: 1000 }).window
      const pending = api.setTitle("pending").catch(e => e.code)
      result.push(await api[action]().then(() => "accepted", e => e.code), await pending)
      finishTitle()
    }
    return result
  }, example.plugin)
  assert.deepEqual(result, ["accepted", "CLOSED", "accepted", "CLOSED"])
})

test("npm entry: clipboard support, text validation and browser errors", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async () => {
    const { default: sdk } = window.pluginPackage
    const copy = text => sdk.clipboard.writeText(text).catch(e => e.code)
    const clipboard = {}
    Object.defineProperty(navigator, "clipboard", { value: clipboard })
    const result = [await sdk.runtime.supports("clipboard.writeText"), await copy("test")]
    clipboard.writeText = async () => { throw new DOMException("blocked", "NotAllowedError") }
    result.push(await sdk.runtime.supports("clipboard.writeText"), await copy(123), await copy("test"))
    clipboard.writeText = async () => { throw new Error("write failed") }
    result.push(await copy("test"))
    return result
  })
  assert.deepEqual(report, [false, "UNSUPPORTED", true, "INVALID_ARGUMENT", "DENIED", "FAILED"])
})

test("iframe: clipboard rejection is returned to the plugin without local fallback", async t => {
  const page = await open(t, example.panel, () => {
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText() {
        if (window === window.top) throw new DOMException("blocked", "NotAllowedError")
      }
    } })
  })
  const plugin = page.frameLocator("#container iframe")
  await plugin.locator("#copy").click()
  await plugin.getByText("DENIED:", { exact: false }).waitFor()
})

test("Wujie: same-origin sends an existing cookie for HTML, JS and CSS", async t => {
  const page = await open(t, "about:blank")
  const entry = `${example.panel}proxy/demo/`
  await page.context().addCookies([{ name: "demo", value: "session", url: entry, httpOnly: true }])
  const requestMap = new Map()
  await page.route(example.panel, route => route.fulfill({ contentType: "text/html", body: '<div id="app"></div>' }))
  await page.route(`${entry}**`, async route => {
    const path = route.request().url().slice(entry.length)
    requestMap.set(path, await route.request().allHeaders())
    if (!path) return route.fulfill({
      contentType: "text/html",
      body: '<html><head><link rel="stylesheet" href="./style.css"></head><body><script src="./main.js"></script></body></html>'
    })
    return path === "main.js"
      ? route.fulfill({ contentType: "text/javascript", body: 'document.body.append("demo ready")' })
      : route.fulfill({ contentType: "text/css", body: "body { color: blue }" })
  })
  await page.goto(example.panel)
  const wujie = await build({ entryPoints: ["wujie"], bundle: true, globalName: "wujiePackage", write: false })
  await page.addScriptTag({ content: wujie.outputFiles[0].text })
  await page.addScriptTag({ content: bridgeBundle })
  await page.evaluate(async entry => {
    const { startApp, destroyApp } = window.wujiePackage
    window.bridge = window.panelPackage.createBridge({
      type: "wujie", name: "demo", url: entry, container: document.querySelector("#app"),
      wujie: { startApp, destroyApp, option: { credentials: "same-origin", headers: { "X-Demo": "test" } } },
      runtime: { version: "demo", locale: "en", theme: "light" }
    })
    await window.bridge.mount()
  }, entry)
  await page.getByText("demo ready").waitFor()
  await page.evaluate(() => window.bridge.destroy())
  for (const file of ["", "main.js", "style.css"]) {
    assert.equal(requestMap.get(file).cookie, "demo=session")
    assert.equal(requestMap.get(file)["x-demo"], "test")
    assert.equal(requestMap.get(file).referer, undefined)
  }
})

test("Wujie: omit by default and no cross-origin cookies with same-origin", async t => {
  const page = await open(t, example.plugin)
  await page.addScriptTag({ content: bridgeBundle })
  await page.context().addCookies([{ name: "demo", value: "session", url: example.plugin }])
  const requestList = []
  await page.route("**/check", async route => {
    requestList.push(await route.request().allHeaders())
    await route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, body: "ok" })
  })
  await page.evaluate(async panel => {
    for (const option of [undefined, { credentials: "omit" }, { credentials: "same-origin" }]) {
      const bridge = window.panelPackage.createBridge({
        type: "wujie", name: "test", url: "/check", container: document.body,
        runtime: { version: "demo", locale: "en", theme: "light" },
        wujie: {
          option,
          async startApp({ fetch }) {
            await fetch("/check", { credentials: "include" })
            await fetch(`${panel}check`, { credentials: "include" })
          },
          async destroyApp() {}
        }
      })
      await bridge.mount()
      await bridge.destroy()
    }
  }, example.panel)
  assert.deepEqual(requestList.map(header => header.cookie), [undefined, undefined, undefined, undefined, "demo=session", undefined])
  for (const header of requestList) assert.equal(header.referer, undefined)
})

test("Wujie: closing during reload keeps the final closed state", async t => {
  const page = await open(t, `${example.panel}?type=wujie`)
  await page.getByText("已加载", { exact: true }).waitFor()
  await page.evaluate(() => Promise.all([
    document.querySelector("#reload").onclick(),
    document.querySelector("#destroy").onclick()
  ]))
  assert.equal(await page.locator("#state").textContent(), "已关闭")
  assert.equal(await page.locator("#container > *").count(), 0)
})

for (const type of ["iframe", "wujie"]) {
  test(`${type}: denied operations neither fall back nor report success`, async t => {
    const page = await open(t, `${example.panel}?type=${type}&deny`, () => {
      Object.defineProperty(navigator, "clipboard", { value: { async writeText() {} } })
    })
    const plugin = type === "iframe" ? page.frameLocator("#container iframe") : page
    const files = []
    page.on("download", file => files.push(file))
    await plugin.getByText('"event.on"', { exact: false }).waitFor()
    assert.deepEqual(JSON.parse(await plugin.locator("#runtime").textContent()).capabilities, ["event.on", "event.off"])
    await plugin.locator("#set-title").click()
    await plugin.getByText("UNSUPPORTED:", { exact: false }).waitFor()
    await plugin.locator("#external").click()
    await plugin.getByText("DENIED:", { exact: false }).waitFor()
    assert.equal(page.context().pages().length, 1)
    await plugin.locator("#container-list").click()
    await plugin.getByText("当前环境未提供容器查询。").waitFor()
    await plugin.locator("#copy").click()
    await plugin.getByText("DENIED:", { exact: false }).waitFor()
    await plugin.locator("#result").evaluate(node => { node.textContent = "" })
    await plugin.locator("#der").click()
    await plugin.getByText("DENIED:", { exact: false }).waitFor()
    assert.equal(files.length, 0)
  })
}

test("no Bridge: iframe times out, Wujie reports missing capability", async t => {
  const page = await open(t, example.plugin)
  await page.evaluate(url => {
    const frame = document.createElement("iframe")
    frame.src = url
    document.body.append(frame)
  }, example.plugin)
  const frame = page.frameLocator("iframe")
  await frame.locator("#info").waitFor()
  assert.deepEqual(await frame.locator("body").evaluate(async () => {
    const sdk = window.dpanel.createSDK({ timeoutMs: 100 })
    const request = () => sdk.file.download({ filename: "test", data: new Blob(["data"]) }).catch(e => e.code)
    const outcome = await Promise.all([sdk.runtime.getInfo().catch(e => e.code), request()])
    window.__POWERED_BY_WUJIE__ = true
    return [...outcome, await request()]
  }), ["TIMEOUT", "TIMEOUT", "UNSUPPORTED"])
})

test("npm entry: standalone capability detection, validation and download", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const [file, result] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(async () => {
      const { default: sdk } = window.pluginPackage
      const data = new Blob(["npm"])
      return [
        await sdk.runtime.supports("file.download"),
        await sdk.runtime.supports("unknown"),
        await sdk.file.download({ filename: "../bad", data }).catch(e => e.code),
        await sdk.file.download({ filename: "demo.txt", data })
      ]
    })
  ])
  assert.equal(file.suggestedFilename(), "demo.txt")
  assert.equal(await readFile(await file.path(), "utf8"), "npm")
  assert.deepEqual(result, [true, false, "INVALID_ARGUMENT", { status: "initiated" }])
})

test("Bridge: copy-only grant validates raw requests and isolates pending writes across reload", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async url => {
    let port, finishCopy, startCopy
    const copyStart = new Promise(resolve => { startCopy = resolve })
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText(text) {
        startCopy(text)
        return new Promise(resolve => { finishCopy = resolve })
      }
    } })
    const bridge = window.panelPackage.createBridge({
      type: "wujie", name: "copy", container: document.body, url, allow: ["clipboard.writeText"],
      runtime: { version: "demo", theme: "light", locale: "zh" },
      wujie: {
        async startApp({ props }) { window.$wujie = { props }; port = props.dpanel.port },
        async destroyApp() {}
      }
    })
    const call = (method, params) => new Promise(resolve => {
      port.onmessage = e => resolve(e.data)
      port.postMessage({ version: 1, id: 1, method, params })
    })
    await bridge.mount()
    const invalid = await call("clipboard.writeText", 123)
    const denyDownload = await call("file.download", { filename: "test", data: new Blob() })
    const sdk = window.pluginPackage.createSDK({ timeoutMs: 500 })
    const pending = sdk.clipboard.writeText("  测试\n").catch(error => error.code)
    const text = await Promise.race([copyStart, pending])
    await bridge.reload()
    finishCopy()
    const info = await call("runtime.getInfo")
    await bridge.destroy()
    return { invalid: invalid.error.code, deny: denyDownload.error.code, text, outcome: await pending, info }
  }, example.plugin)
  assert.equal(report.invalid, "INVALID_ARGUMENT")
  assert.equal(report.deny, "DENIED")
  assert.equal(report.text, "  测试\n")
  assert.equal(report.outcome, "CLOSED")
  assert.deepEqual(report.info.result.capabilities, ["clipboard.writeText", "event.on", "event.off"])
})

test("Wujie: old ports, malformed requests and concurrent window lifecycle", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  const files = []
  page.on("download", file => files.push(file))
  const report = await page.evaluate(async url => {
    const ports = []
    const names = []
    const destroyList = []
    const option = {
      type: "wujie", name: "demo", url, container: document.body, allow: ["file.download"],
      runtime: { version: "demo", theme: "light", locale: "zh", privateField: "do not forward" },
      wujie: {
        async startApp({ name, props }) { names.push(name); ports.push(props.dpanel.port) },
        async destroyApp(name) { destroyList.push(name) }
      }
    }
    const bridge = window.panelPackage.createBridge(option)
    await Promise.all([bridge.mount(), bridge.mount()])
    const first = ports[0]
    const call = (port, data) => new Promise(resolve => {
      port.onmessage = e => resolve(e.data)
      port.postMessage({ version: 1, id: 1, ...data })
    })
    const invalid = await call(first, { method: "file.download", params: { filename: "bad", data: 123 } })
    const denyCopy = await call(first, { method: "clipboard.writeText", params: "test" })
    const wrongVersion = await call(first, { method: "runtime.getInfo", version: 2 })
    const unknown = await call(first, { method: "unknown" })
    await bridge.reload()
    first.postMessage({ version: 1, id: 2, method: "file.download", params: { filename: "old", data: new Blob(["old"]) } })
    const current = await call(ports[1], { method: "runtime.getInfo" })
    await Promise.all([bridge.destroy(), bridge.destroy()])
    const closed = await bridge.mount().catch(e => e.code)
    for (let i = 0; i < 3; i++) {
      const next = window.panelPackage.createBridge(option)
      await next.mount()
      await next.destroy()
    }
    return {
      errors: [invalid.error.code, denyCopy.error.code, wrongVersion.error.code, unknown.error.code, closed],
      current, names, destroyList, remaining: document.querySelectorAll("div").length
    }
  }, example.plugin)
  assert.deepEqual(report.errors, ["INVALID_ARGUMENT", "DENIED", "PROTOCOL", "UNSUPPORTED", "CLOSED"])
  assert.deepEqual(report.current.result.host, { version: "demo", theme: "light", locale: "zh" })
  assert.equal(new Set(report.names).size, 5)
  assert.deepEqual(report.destroyList, report.names)
  assert.equal(report.remaining, 0)
  assert.equal(files.length, 0)
})

test("two iframes of the same origin keep distinct runtimes and permissions after reload", async t => {
  const page = await open(t, example.plugin)
  await page.addScriptTag({ content: bridgeBundle })
  await page.evaluate(async url => {
    window.panelMap = {}
    const mount = (name, allow) => {
      const container = document.createElement("section")
      container.id = name
      document.body.append(container)
      const bridge = window.panelPackage.createBridge({
        type: "iframe", container, url, name, allow,
        runtime: { theme: name, locale: "zh", version: "demo" },
        service: name === "second" ? { v1: { who: async () => name } } : undefined
      })
      window.panelMap[name] = bridge
      return bridge.mount()
    }
    await Promise.all([mount("first"), mount("second", ["file.download"])])
  }, example.plugin)
  const first = page.frameLocator("#first iframe")
  const second = page.frameLocator("#second iframe")
  await first.getByText('"theme": "first"', { exact: false }).waitFor()
  await second.getByText('"theme": "second"', { exact: false }).waitFor()
  for (const frame of [first, second]) {
    await frame.locator("body").evaluate(async () => {
      window.changeList = []
      await window.dpanel.event.on("docker.change", value => window.changeList.push(value))
    })
  }
  await page.evaluate(() => {
    window.panelMap.first.emit("docker.change", "local")
    window.panelMap.second.emit("docker.change", "remote")
  })
  const readChangeList = async () => {
    await window.dpanel.runtime.getInfo()
    return window.changeList
  }
  assert.deepEqual(await first.locator("body").evaluate(readChangeList), ["local"])
  assert.deepEqual(await second.locator("body").evaluate(readChangeList), ["remote"])
  await first.locator("#runtime").evaluate(node => { node.textContent = ""; location.reload() })
  await first.getByText('"theme": "first"', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.panelMap.first.emit("docker.change", "stale")), false)
  await first.locator("#der").click()
  await first.getByText("DENIED:", { exact: false }).waitFor()
  await second.locator("#info").click()
  await second.getByText('"file.download"', { exact: false }).waitFor()
  const who = () => window.dpanel.service.v1.who().catch(e => e.code)
  assert.equal(await first.locator("body").evaluate(who), "UNSUPPORTED")
  assert.equal(await second.locator("body").evaluate(who), "second")
})

test("Events: first SDK call subscribes, listeners share one subscription and detach independently", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async url => {
    const sdk = window.pluginPackage.default
    const bridge = window.panelPackage.createBridge({
      type: "wujie", container: document.body, name: "events", url,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { window.$wujie = { props } }, async destroyApp() {} }
    })
    const sent = [bridge.emit("update")]
    await bridge.mount()
    const calls = []
    const first = data => calls.push(["first", data.value])
    const second = data => calls.push(["second", data.value])
    const logout = data => calls.push(["logout", data === undefined])
    await Promise.all([sdk.event.on("update", first), sdk.event.on("update", second), sdk.event.on("update", first)])
    await sdk.event.on("user.logout", logout)
    const payload = { value: 1 }
    sent.push(bridge.emit("update", payload), bridge.emit("user.logout"))
    payload.value = 2
    await sdk.runtime.getInfo()
    await sdk.event.off("update", first)
    await sdk.event.off("update", first)
    sent.push(bridge.emit("update", payload))
    await sdk.runtime.getInfo()
    bridge.emit("update", { value: "queued" })
    await Promise.all([sdk.event.off("update", second), sdk.event.on("update", first)])
    bridge.emit("update", { value: 3 })
    await sdk.runtime.getInfo()
    await sdk.event.off("update", first)
    sent.push(bridge.emit("update", payload))
    const errors = []
    for (const fn of [() => bridge.emit(""), () => bridge.emit("user.logout", () => {}),
      () => sdk.event.on(" bad", first), () => sdk.event.on("update", null), () => sdk.event.off("update", 1)]) {
      try { await fn() } catch (error) { errors.push(error.code) }
    }
    await bridge.reload()
    sent.push(bridge.emit("user.logout"))
    const fresh = window.pluginPackage.createSDK()
    await fresh.event.on("user.logout", () => calls.push(["fresh"]))
    sent.push(bridge.emit("user.logout"))
    await fresh.runtime.getInfo()
    await bridge.destroy()
    try { bridge.emit("user.logout") } catch (error) { errors.push(error.code) }
    return { calls, sent, errors }
  }, example.plugin)
  assert.deepEqual(report.calls, [["first", 1], ["second", 1], ["logout", true], ["second", 2], ["first", 3], ["fresh"]])
  assert.deepEqual(report.sent, [false, true, true, true, false, false, true])
  assert.deepEqual(report.errors, [...Array(5).fill("INVALID_ARGUMENT"), "CLOSED"])
})

test("Events: standalone and old hosts reject subscriptions, malformed events cannot consume replies", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async () => {
    const sdk = window.pluginPackage.createSDK({ timeoutMs: 500 })
    const calls = [], methods = []
    const handler = value => calls.push(value)
    const errors = [await sdk.event.on("test", handler).catch(e => e.code)]
    const { port1, port2 } = new MessageChannel()
    window.$wujie = { props: { dpanel: { version: 1, port: port2 } } }
    port1.onmessage = ({ data: { id, method } }) => {
      methods.push(method)
      if (methods.length === 1) return port1.postMessage({ id, error: { code: "UNSUPPORTED", message: "old" } })
      if (method === "runtime.getInfo") {
        const event = { type: "event", version: 1, name: "test", payload: "ok" }
        port1.postMessage({ ...event, id, result: "not a reply" })
        port1.postMessage({ ...event, version: 2 })
        port1.postMessage({ ...event, name: "other" })
        port1.postMessage(event)
        return port1.postMessage({ id, result: { host: { version: "demo", theme: "light", locale: "en" }, capabilities: [] } })
      }
      port1.postMessage({ id, result: undefined })
    }
    errors.push(await sdk.event.on("test", handler).catch(e => e.code))
    await sdk.event.on("test", handler)
    await sdk.runtime.getInfo()
    await sdk.event.off("test", handler)
    port1.close()
    return { errors, calls, methods }
  })
  assert.deepEqual(report.errors, ["UNSUPPORTED", "UNSUPPORTED"])
  assert.deepEqual(report.calls, ["ok"])
  assert.deepEqual(report.methods, ["event.on", "event.on", "runtime.getInfo", "event.off"])
})

test("stalled Wujie mount: timeout, retry and close release each instance", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  const report = await page.evaluate(async url => {
    const names = [], destroyList = [], signalList = []
    window.fetch = (input, init) => new Promise((_, reject) => {
      const { signal } = new Request(input, init)
      signalList.push(signal)
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
    const bridge = window.panelPackage.createBridge({
      type: "wujie", name: "test", container: document.body, url, timeoutMs: 80,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: {
        option: { signal: new AbortController().signal },
        startApp({ name, fetch }) { names.push(name); return fetch(url) },
        async destroyApp(name) { destroyList.push(name) }
      }
    })
    const timeout = await bridge.mount().catch(e => e.code)
    const pending = bridge.mount().catch(e => e.code)
    await Promise.resolve()
    await bridge.destroy()
    return {
      timeout, pending: await pending, names, destroyList, remaining: document.querySelectorAll("div").length,
      abortCodeList: signalList.map(signal => signal.reason?.code)
    }
  }, example.plugin)
  assert.equal(report.timeout, "TIMEOUT")
  assert.equal(report.pending, "CLOSED")
  assert.deepEqual(report.abortCodeList, ["TIMEOUT", "CLOSED"])
  assert.equal(report.names.length, 2)
  assert.deepEqual(report.names, report.destroyList)
  assert.equal(report.remaining, 0)
})

test("SDK pairs concurrent replies by id, handles wrong protocol, timeout and close", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async () => {
    const { createSDK } = window.pluginPackage
    const { port1, port2 } = new MessageChannel()
    window.$wujie = { props: { dpanel: { version: 1, port: port2 } } }
    const sdk = createSDK({ timeoutMs: 200 })
    const list = []
    port1.onmessage = ({ data }) => {
      list.push(data.id)
      if (list.length === 2) {
        for (const id of [...list].reverse()) {
          port1.postMessage({ id, result: { capabilities: [], host: { version: String(id), locale: "en", theme: "light" } } })
        }
      }
      if (list.length === 4) port1.postMessage({ type: "close" })
    }
    const get = () => sdk.runtime.getInfo().then(info => info.host.version, e => e.code)
    const result = await Promise.all([get(), get()])
    result.push(await get(), await get())
    window.$wujie.props.dpanel.version = 2
    result.push(await createSDK().runtime.getInfo().catch(e => e.code))
    return result
  })
  assert.deepEqual(report, ["1", "2", "TIMEOUT", "CLOSED", "PROTOCOL"])
})

test("restricted iframe: Chrome blocks the direct link before the Bridge handles download", async t => {
  const page = await open(t, example.panel)
  const plugin = page.frameLocator("#container iframe")
  await plugin.getByText('"environment": "iframe"', { exact: false }).waitFor()
  const files = []
  page.on("download", file => files.push(file.suggestedFilename()))
  const blocked = page.waitForEvent("console", message => message.text().includes("allow-downloads"))
  await plugin.locator("body").evaluate(() => {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob(["test"]))
    link.download = "direct.txt"
    document.body.append(link)
    link.textContent = "Direct download"
  })
  await plugin.getByText("Direct download").click()
  await blocked
  await Promise.all([page.waitForEvent("download"), plugin.locator("#der").click()])
  assert.deepEqual(files, ["caddy-root.cer"])
})

test("iframe: a pinned SDK ignores a different parent origin", async t => {
  const page = await open(t, example.panel)
  const plugin = page.frameLocator("#container iframe")
  await plugin.getByText('"environment": "iframe"', { exact: false }).waitFor()
  const outcome = await plugin.locator("body").evaluate(async () => {
    const pinned = window.dpanel.createSDK({ hostOrigin: location.origin, timeoutMs: 100 })
    return pinned.runtime.getInfo().catch(error => error.code)
  })
  assert.equal(outcome, "TIMEOUT")
})

test("Service: registration is per instance, versioned, and limited to own methods", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async url => {
    const { createBridge, DPanelError } = window.panelPackage
    const v1 = Object.assign(Object.create({ inherited: () => "private" }), {
      lookup: { status: "deprecated", reason: "Use v2", replacement: "service.v2.lookup",
        handler: async function internalName(value) { return { old: value } } },
      retired: { status: "removed", reason: "Gone", replacement: "service.v2.lookup" },
      rejected() { throw new DPanelError("DENIED", "Not allowed") },
      invalid() { throw new DPanelError("INVALID_ARGUMENT", "Expected text") },
      failure() { throw new Error("private panel error") },
      badResult() { return { callback() {} } }
    })
    const bridge = createBridge({
      type: "wujie", container: document.body, name: "service", url,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { window.$wujie = { props } }, async destroyApp() {} },
      service: { v1, v2: { lookup: async (a, b) => [a, b] } }
    })
    v1.late = () => "not registered"
    await bridge.mount()
    const { service, runtime } = window.pluginPackage.default
    const info = await runtime.getInfo()
    const support = await Promise.all(["v1.lookup", "v2.lookup", "v1.retired", "v3.lookup", "v2.invalid"]
      .map(name => runtime.supports(`service.${name}`)))
    const result = await Promise.all([service.v1.lookup("one"), service.v2.lookup(2, 3)])
    const errors = []
    await service.v1.lookup(() => {}).catch(e => errors.push([e.code, e.message]))
    for (const method of [service.v1.retired, service.v1.rejected, service.v1.invalid, service.v1.failure,
      service.v1.badResult, service.v1.inherited, service.v1.internalName, service.v1.late, service.v3.lookup, service.v2.invalid]) {
      await method().catch(e => errors.push([e.code, e.message]))
    }
    await bridge.destroy()
    return { result, support, notice: info.serviceNotice, errors, reserved: [service.then, service.v1.then,
      service.v1.constructor, service.v1.toString, service.v1.__proto__, service.v1["a.b"]].every(v => v === undefined) }
  }, example.plugin)
  assert.deepEqual(report.result, [{ old: "one" }, [2, 3]])
  assert.deepEqual(report.support, [true, true, false, false, false])
  assert.deepEqual(report.notice, {
    "service.v1.lookup": { status: "deprecated", reason: "Use v2", replacement: "service.v2.lookup" },
    "service.v1.retired": { status: "removed", reason: "Gone", replacement: "service.v2.lookup" }
  })
  assert.deepEqual(report.errors.map(([code]) => code), ["INVALID_ARGUMENT", "REMOVED", "DENIED", "INVALID_ARGUMENT", "FAILED", "FAILED",
    "UNSUPPORTED", "UNSUPPORTED", "UNSUPPORTED", "UNSUPPORTED", "UNSUPPORTED"])
  assert.match(report.errors[1][1], /Gone.*service\.v2\.lookup/)
  assert.doesNotMatch(JSON.stringify(report.errors), /private panel error/)
  assert.ok(report.reserved)
})

test("Service: raw port cannot traverse objects, invoke unregistered targets or submit malformed arguments", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  const report = await page.evaluate(async url => {
    let port, count = 0
    const option = {
      type: "wujie", container: document.body, name: "raw", url,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { port = props.dpanel.port }, async destroyApp() {} }
    }
    const { createBridge } = window.panelPackage
    const service = { v1: { check: () => ++count } }
    const bridge = createBridge({ ...option, service })
    const invalid = []
    for (const service of [{ v1: { constructor() {} } }, { v1: { get secret() { throw Error("getter") } } },
      { v1: { check: "https://example.org" } }, { v1: { check: Object.create({ handler() {} }) } }, { latest: {} }]) {
      try { createBridge({ ...option, service }) } catch (error) { invalid.push(error.code) }
    }
    await bridge.mount()
    const call = (method, params) => new Promise(resolve => {
      port.onmessage = ({ data }) => resolve(data.error?.code ?? data.result)
      port.postMessage({ version: 1, id: 1, method, params })
    })
    const errors = []
    for (const method of ["service.v1.constructor", "service.v1.__proto__", "service.v1.check.call",
      "service.v1.toString", "service.v2.check", "https://example.org", "service.check"]) {
      errors.push(await call(method, []))
    }
    errors.push(await call("service.v1.check", { url }))
    const result = await call("service.v1.check", [])
    await bridge.destroy()
    return { errors, invalid, result }
  }, example.plugin)
  assert.deepEqual(report.invalid, Array(5).fill("INVALID_ARGUMENT"))
  assert.deepEqual(report.errors, [...Array(7).fill("UNSUPPORTED"), "INVALID_ARGUMENT"])
  assert.equal(report.result, 1)
})

test("Service: independent request timeout, late replies, close and legacy Bridge response", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async () => {
    const { createSDK } = window.pluginPackage
    const { port1, port2 } = new MessageChannel()
    window.$wujie = { props: { dpanel: { version: 1, port: port2 } } }
    const sdk = createSDK({ timeoutMs: 1000, serviceTimeoutMs: 100 })
    let late
    port1.onmessage = ({ data: { id, method } }) => {
      if (method === "service.v1.stall") { late = id; return }
      if (method === "runtime.getInfo") {
        port1.postMessage({ id: late, result: "late" })
        setTimeout(() => port1.postMessage({ id, result: { capabilities: [],
          host: { version: "legacy", locale: "en", theme: "light" } } }), 150)
      } else if (method === "service.v1.close") port1.postMessage({ type: "close" })
      else port1.postMessage({ id, error: { code: "UNSUPPORTED", message: "Unknown method" } })
    }
    const result = []
    try { createSDK({ serviceTimeoutMs: 0 }) } catch (e) { result.push(e.code) }
    result.push(await sdk.service.v1.stall().catch(e => e.code))
    result.push(await sdk.runtime.supports("service.v1.stall"))
    result.push(await sdk.service.v1.unknown().catch(e => e.code))
    result.push(await sdk.service.v1.close().catch(e => e.code))
    port1.close()
    return result
  })
  assert.deepEqual(report, ["INVALID_ARGUMENT", "TIMEOUT", false, "UNSUPPORTED", "CLOSED"])
})

test("Service: reloading closes pending requests and discards previous window results", async t => {
  const page = await open(t, "about:blank")
  await page.addScriptTag({ content: bridgeBundle })
  await page.addScriptTag({ content: sdkBundle })
  const report = await page.evaluate(async url => {
    let start, finish
    const ready = new Promise(resolve => { start = resolve })
    const bridge = window.panelPackage.createBridge({
      type: "wujie", name: "reload", url, container: document.body,
      runtime: { version: "demo", locale: "en", theme: "light" },
      wujie: { async startApp({ props }) { window.$wujie = { props } }, async destroyApp() {} },
      service: { v1: { query: async name => {
        if (name === "current") return name
        start()
        return new Promise(resolve => { finish = resolve })
      } } }
    })
    await bridge.mount()
    const { createSDK } = window.pluginPackage
    const old = createSDK({ serviceTimeoutMs: 1000 }).service.v1.query("old").catch(e => e.code)
    await ready
    await bridge.reload()
    const current = createSDK({ serviceTimeoutMs: 1000 }).service.v1.query("current")
    finish("old")
    const result = await Promise.all([old, current])
    await bridge.destroy()
    return result
  }, example.plugin)
  assert.deepEqual(report, ["CLOSED", "current"])
})
