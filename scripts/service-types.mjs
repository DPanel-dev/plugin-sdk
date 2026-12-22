import { mkdir, readFile, writeFile } from "node:fs/promises"

const source = process.env.PLUGIN_SERVICE_TYPES || "types/plugin-service.d.ts"
const target = "dist/plugin-service.d.ts"
let declaration
try {
  declaration = await readFile(source)
} catch (error) {
  if (error.code !== "ENOENT" || !process.env.PLUGIN_SERVICE_TYPES) throw error
  console.warn(`Service declaration not found: ${source}. Using the SDK default.`)
  declaration = await readFile("types/plugin-service.d.ts")
}

if (process.argv.includes("--check")) {
  if (!declaration.equals(await readFile(target))) {
    throw new Error("Service declaration changed. Rebuild with the same PLUGIN_SERVICE_TYPES before packing.")
  }
} else {
  await mkdir("dist", { recursive: true })
  await writeFile(target, declaration)
}
