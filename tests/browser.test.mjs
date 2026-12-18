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
    assert.deepEqual(info.capabilities, ["file.download", "clipboard.writeText"])
    assert.ok(info.client.language)
    if (embedded) {
      assert.deepEqual(info.host, { version: "demo", locale: "zh-CN", theme: "light" })
      await page.click("#theme")
      await plugin.locator("#info").click()
      await plugin.getByText('"theme": "dark"', { exact: false }).waitFor()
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
    await plugin.getByText('"capabilities": []', { exact: false }).waitFor()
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
  assert.ok(["CLOSED", "TIMEOUT"].includes(report.outcome))
  assert.deepEqual(report.info.result.capabilities, ["clipboard.writeText"])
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
    const mount = (name, allow) => {
      const container = document.createElement("section")
      container.id = name
      document.body.append(container)
      const bridge = window.panelPackage.createBridge({
        type: "iframe", container, url, name, allow,
        runtime: { theme: name, locale: "zh", version: "demo" }
      })
      return bridge.mount()
    }
    await Promise.all([mount("first"), mount("second", ["file.download"])])
  }, example.plugin)
  const first = page.frameLocator("#first iframe")
  const second = page.frameLocator("#second iframe")
  await first.getByText('"theme": "first"', { exact: false }).waitFor()
  await second.getByText('"theme": "second"', { exact: false }).waitFor()
  await first.locator("#runtime").evaluate(node => { node.textContent = ""; location.reload() })
  await first.getByText('"theme": "first"', { exact: false }).waitFor()
  await first.locator("#der").click()
  await first.getByText("DENIED:", { exact: false }).waitFor()
  await second.locator("#info").click()
  await second.getByText('"file.download"', { exact: false }).waitFor()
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
