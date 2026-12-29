import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { initialServices } from "../backend/catalog.mjs";
import { quoteItem } from "../frontend/spark-contracts.mjs";

const projectId = "demo-agendamento-jm";
if (process.env.GCLOUD_PROJECT !== projectId || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099"
  || process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080") throw new Error("Inicie pelo comando npm run dev.");

const localApp = initializeApp({ projectId });
const firestore = getFirestore(localApp);
const auth = getAuth(localApp);
const uid = "barbeiro-sintetico";
const credentials = { email: "barbeiro@example.test", password: "barbearia-local-2026" };
const items = Object.fromEntries(initialServices.map(service => [service.id, quoteItem(service)]));
await firestore.batch().set(firestore.doc("catalogo/ativo"), { items })
  .set(firestore.doc("catalogo/gestao"), { items }).set(firestore.doc("config/agenda"), { enabled: true })
  .set(firestore.doc(`admins/${uid}`), { active: true }).commit();
try {
  await auth.createUser({ uid, ...credentials });
} catch (error) {
  if (error.code !== "auth/uid-already-exists") throw error;
  await auth.updateUser(uid, credentials);
}

const root = new URL("../", import.meta.url);
const firebaseModules = new Set(["firebase-app.js", "firebase-auth.js", "firebase-firestore.js"]);
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
  + "connect-src 'self' http://127.0.0.1:8080 http://127.0.0.1:9099; "
  + "frame-src http://127.0.0.1:9099; object-src 'none'; base-uri 'none'";

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://127.0.0.1:4173");
  const sdk = /^\/__firebase\/([\w-]+\.js)$/.exec(pathname)?.[1];
  try {
    let data, mime;
    if (pathname === "/" || pathname === "/index.html") {
      data = (await readFile(new URL("index.html", root), "utf8"))
        .replace(/<link[^>]+https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>\r?\n/g, "");
      mime = "text/html";
    } else if (sdk && firebaseModules.has(sdk)) {
      data = (await readFile(new URL(`node_modules/firebase/${sdk}`, root), "utf8"))
        .replaceAll("https://www.gstatic.com/firebasejs/10.7.1/", "/__firebase/");
      mime = "text/javascript";
    } else if (pathname === "/agenda.mjs" || /^\/frontend\/[a-z-]+\.mjs$/.test(pathname)) {
      data = await readFile(new URL(pathname.slice(1), root));
      mime = "text/javascript";
    } else if (/^\/frontend\/(theme|booking|admin)\.css$/.test(pathname)) {
      data = await readFile(new URL(pathname.slice(1), root));
      mime = "text/css";
    } else if (/^\/frontend\/fonts\/(inter|instrument-serif)\.woff2$/.test(pathname)) {
      data = await readFile(new URL(pathname.slice(1), root));
      mime = "font/woff2";
    } else if (pathname === "/frontend/assets/jm-cenario.webp") {
      data = await readFile(new URL("frontend/assets/jm-cenario.webp", root));
      mime = "image/webp";
    } else if (pathname === "/favicon.ico") {
      response.writeHead(204).end();
      return;
    } else {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime, "Content-Security-Policy": csp });
    response.end(data);
  } catch {
    response.writeHead(404).end();
  }
}).listen(4173, "127.0.0.1", () => {
  console.log("Agenda local: http://127.0.0.1:4173/?emulator=1");
});
