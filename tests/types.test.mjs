import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { test } from "node:test"

const declaration = await readFile("dist/plugin-service.d.ts")
const mode = declaration.equals(await readFile("types/plugin-service.d.ts")) ? "default" : "app"

test(`TypeScript: SDK and Bridge entries with ${mode} Service declaration`, () => {
  execFileSync(process.execPath, [
    "node_modules/typescript/bin/tsc", "--noEmit", "--strict", "--module", "ESNext",
    "--moduleResolution", "bundler", "--target", "ES2022", `tests/service-${mode}.ts`
  ], { stdio: "inherit" })
})
