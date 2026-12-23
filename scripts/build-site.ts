// Bundle the page into dist/ with relative URLs, so it works under any path.
import { rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = join(root, "dist");
await rm(outdir, { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: [join(root, "src/web/index.html")],
  outdir,
  target: "browser",
  minify: true,
  publicPath: "./",
  naming: { chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
});
const page = await Bun.file(join(outdir, "index.html")).text();
for (const [, url = ""] of page.matchAll(/(?:src|href)="([^"]*)"/g)) {
  if (!/^(\.\/|#|https:\/\/)/.test(url)) throw new Error(`index.html must use relative URLs, found ${url}`);
}
for (const file of result.outputs) {
  console.log(`${(file.size / 1024).toFixed(1).padStart(8)} KB  ${file.path.slice(outdir.length + 1)}`);
}
