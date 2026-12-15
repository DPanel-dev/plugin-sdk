import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"

async function bundle(entry, define) {
  const result = await build({ entryPoints: [entry], define, write: false, bundle: true, format: "iife" })
  return result.outputFiles[0].text
}

async function serve(files) {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0]
    if (!Object.hasOwn(files, path)) return res.writeHead(404).end()
    res.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": path.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8"
    })
    res.end(files[path])
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}

export async function startExample() {
  const pem = await readFile("examples/sdk/sample.pem", "utf8")
  const plugin = await serve({
    "/": await readFile("examples/sdk/index.html"),
    "/dpanel.js": await readFile("dist/dpanel.js"),
    "/plugin.js": await bundle("examples/sdk/plugin.js", { SAMPLE_PEM: JSON.stringify(pem) })
  })
  try {
    const panel = await serve({
      "/": await readFile("examples/bridge/index.html"),
      "/panel.js": await bundle("examples/bridge/panel.js", { PLUGIN_URL: JSON.stringify(plugin.url) })
    })
    return { plugin: plugin.url, panel: panel.url, close() { panel.close(); plugin.close() } }
  } catch (error) {
    plugin.close()
    throw error
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { plugin, panel } = await startExample()
  console.log(`模拟面板：${panel}\n独立访问：${plugin}`)
}
