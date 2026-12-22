import { build } from "esbuild"

await build({
  entryPoints: ["server/vercel-handler.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: "api/index.mjs",
  external: ["@neondatabase/serverless"],
  banner: {
    js: 'import { createRequire as __obCreateRequire } from "node:module"; const require = __obCreateRequire(import.meta.url);',
  },
})

console.log("Built api/index.mjs")
