import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";

test("manutenção bloqueia sessão antiga e administrador, mas não substitui controle IAM", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-agendamento-jm", firestore: {
    host: "127.0.0.1", port: 8080, rules: "rules_version = '2'; service cloud.firestore { match /databases/{database}/documents { match /{path=**} { allow read, write: if true; } } }"
  } });
  let maintenance;
  try {
    const oldTab = env.authenticatedContext("old-user").firestore();
    const admin = env.authenticatedContext("admin").firestore();
    await env.withSecurityRulesDisabled(async context => {
      const privileged = context.firestore();
      await setDoc(doc(privileged, "admins/admin"), { active: true });
      await setDoc(doc(privileged, "agendamento/sintetico"), { status: "confirmed" });
    });
    await getDoc(doc(oldTab, "agendamento/sintetico"));
    await getDoc(doc(admin, "agendamento/sintetico"));
    maintenance = await initializeTestEnvironment({ projectId: "demo-agendamento-jm", firestore: {
      host: "127.0.0.1", port: 8080, rules: await readFile("firestore.maintenance.rules", "utf8")
    } });
    await assertFails(setDoc(doc(oldTab, "agendamento/nova"), { status: "confirmed" }));
    await assertFails(updateDoc(doc(admin, "agendamento/sintetico"), { status: "cancelled" }));
    await assertFails(getDoc(doc(admin, "agendamento/sintetico")));
    // A operação privilegiada acima funciona mesmo com as regras de manutenção.
  } finally { if (maintenance) await maintenance.cleanup(); await env.cleanup(); }
});
