import type { APIRoute, GetStaticPaths } from "astro";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const resolvePackage = createRequire(import.meta.url).resolve;
const directory = join(dirname(resolvePackage("pretendard/package.json")), "dist", "web", "variable");
const subsetFolder = "woff2-dynamic-subset";
const subsetName = /^PretendardVariable\.subset\.\d+\.woff2$/;

export const getStaticPaths: GetStaticPaths = async () => {
  const subsets = (await readdir(join(directory, subsetFolder))).filter(file => subsetName.test(file));
  return ["font.css", ...subsets.map(file => `${subsetFolder}/${file}`)].map(asset => ({ params: { asset } }));
};

export const GET: APIRoute = async ({ params }) => {
  const asset = params.asset ?? "";
  if (asset === "font.css") {
    const css = await readFile(join(directory, "pretendardvariable-dynamic-subset.css"), "utf8");
    return new Response(css, { headers: { "Content-Type": "text/css; charset=utf-8" } });
  }
  const file = asset.slice(subsetFolder.length + 1);
  if (!asset.startsWith(subsetFolder + "/") || !subsetName.test(file)) return new Response(null, { status: 404 });
  const font = await readFile(join(directory, subsetFolder, file));
  return new Response(font, { headers: { "Content-Type": "font/woff2" } });
};
