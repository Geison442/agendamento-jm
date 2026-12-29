import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = join(root, "dist");
const assets = ["agenda.mjs", "frontend/main.mjs", "frontend/firebase.mjs", "frontend/firebase-config-current.mjs", "frontend/ui.mjs", "frontend/booking.mjs",
  "frontend/cancellation.mjs", "frontend/admin.mjs", "frontend/admin-calendar.mjs", "frontend/admin-catalog.mjs",
  "frontend/admin-overview.mjs", "frontend/spark-agenda.mjs", "frontend/spark-contracts.mjs", "frontend/theme.css",
  "frontend/booking.css", "frontend/admin.css", "frontend/assets/jm-cenario.webp", "frontend/fonts/inter.woff2",
  "frontend/fonts/inter-OFL.txt", "frontend/fonts/instrument-serif.woff2", "frontend/fonts/instrument-serif-OFL.txt"];
const allowed = new Set([...assets, "index.html", "_headers"]);

async function assertClean(prefix = "") {
  for (const entry of await readdir(join(destination, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory() && [...allowed].some(file => file.startsWith(path + "/"))) await assertClean(path + "/");
    else if (!entry.isFile() || !allowed.has(path)) throw new Error(`Arquivo fora da lista de publicação: ${path}`);
  }
}

await mkdir(destination, { recursive: true });
await assertClean();
for (const asset of assets) {
  const target = join(destination, asset);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, asset), target);
}
const html = (await readFile(join(root, "index.html"), "utf8"))
  .replace(/<link[^>]+https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>\r?\n/g, "");
await writeFile(join(destination, "index.html"), html);
await writeFile(join(destination, "_headers"), [
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: no-referrer",
  "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
  "  Content-Security-Policy: default-src 'self'; script-src 'self' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  ""
].join("\n"));
console.log(`Cloudflare Pages: dist (${allowed.size} arquivos estáticos permitidos).`);
