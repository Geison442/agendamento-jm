import { firebaseConfig } from "./firebase-config-current.mjs";
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const requested = new URLSearchParams(location.search).get("emulator") === "1";
if (loopback.has(location.hostname) !== requested) {
  throw new Error("Para homologação, abra o endereço local com ?emulator=1.");
}

if (!requested && (!firebaseConfig || typeof firebaseConfig.projectId !== "string"
  || firebaseConfig.projectId !== "jmbarbearia-efe18"
  || !firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.appId
  || firebaseConfig.authDomain !== `${firebaseConfig.projectId}.firebaseapp.com`)) {
  throw new Error("Configure explicitamente o Firebase existente da barbearia.");
}
const base = requested ? "/__firebase" : "https://www.gstatic.com/firebasejs/10.7.1";
const [{ initializeApp }, authSdk, firestore] = await Promise.all([
  import(`${base}/firebase-app.js`),
  import(`${base}/firebase-auth.js`),
  import(`${base}/firebase-firestore.js`)
]);

const config = requested ? {
  apiKey: "demo-agendamento-jm",
  authDomain: "127.0.0.1:9099",
  projectId: "demo-agendamento-jm",
  appId: "demo-agendamento-jm"
} : firebaseConfig;

const app = initializeApp(config);
const proofApp = initializeApp(config, "jm-proof");
const auth = authSdk.getAuth(app);
const proofAuth = authSdk.initializeAuth(proofApp, { persistence: authSdk.inMemoryPersistence });
const adminDb = firestore.getFirestore(app);
const bookingDb = firestore.getFirestore(proofApp);
if (requested) {
  for (const client of [auth, proofAuth]) authSdk.connectAuthEmulator(client, "http://127.0.0.1:9099", { disableWarnings: true });
  for (const database of [adminDb, bookingDb]) firestore.connectFirestoreEmulator(database, "127.0.0.1", 8080);
}

export const session = {
  watch: callback => authSdk.onAuthStateChanged(auth, callback),
  login: (email, password) => authSdk.signInWithEmailAndPassword(auth, email, password),
  logout: () => authSdk.signOut(auth),
};

let identityQueue = Promise.resolve();
function withIdentity(id, code, create, action) {
  const operation = identityQueue.then(async () => {
    const email = bookingEmail(id);
    const password = `${code}.aA1`;
    let credential;
    try {
      if (create) {
        credential = await authSdk.createUserWithEmailAndPassword(proofAuth, email, password).catch(error => {
          if (error.code !== "auth/email-already-in-use") throw error;
          return authSdk.signInWithEmailAndPassword(proofAuth, email, password);
        });
      } else {
        credential = await authSdk.signInWithEmailAndPassword(proofAuth, email, password);
      }
      return await action(credential.user);
    } catch (error) {
      if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(error.code)) {
        throw new AgendaError("not-found", "Reserva ou comprovante inválido.");
      }
      if (error.code === "auth/too-many-requests") throw new AgendaError("resource-exhausted", "Tente novamente mais tarde.");
      throw error;
    } finally {
      if (credential) await authSdk.signOut(proofAuth);
    }
  });
  identityQueue = operation.catch(() => {});
  return operation;
}
import { bookingEmail, createSparkAgenda } from "./spark-agenda.mjs";
import { AgendaError } from "./spark-contracts.mjs";


const api = createSparkAgenda({ sdk: firestore, adminDb, bookingDb, withIdentity });
export const callApi = (name, data) => api[name](data);
