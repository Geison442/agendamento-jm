import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const cli = fileURLToPath(new URL("node_modules/firebase-tools/lib/bin/firebase.js", root));
const mode = process.argv[2] ?? "integration";
const command = new Map([
  ["integration", "node --test agenda.spark.test.mjs"],
  ["browser", "playwright test"],
  ["all", "node --test agenda.spark.test.mjs && playwright test"],
  ["serve", "node tools/local-site.mjs"]
]).get(mode);
if (!command) throw new Error("Modo local inválido.");
const env = {
  ...process.env,
  CI: "true",
  METADATA_SERVER_DETECTION: "none",
  GOOGLE_APPLICATION_CREDENTIALS: join(tmpdir(), `agenda-no-credentials-${randomBytes(16).toString("hex")}.json`)
};
delete env.FIREBASE_TOKEN;
const child = spawn(process.execPath, [
  cli, "emulators:exec", "--config", "firebase.json", "--project", "demo-agendamento-jm",
  "--only", "auth,firestore", "--non-interactive", command
], { cwd: fileURLToPath(root), stdio: "inherit", env });
process.exitCode = await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", code => resolve(code ?? 1));
});
