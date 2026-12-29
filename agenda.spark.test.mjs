import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import * as sdk from "firebase/firestore";
import { agenda, addDays, businessNow, legacyDay, weekday } from "./agenda.mjs";
import { initialServices } from "./backend/catalog.mjs";
import { bookingEmail, createSparkAgenda, emptyDay } from "./frontend/spark-agenda.mjs";
import { cancellationPassword, quoteItem, sha256 } from "./frontend/spark-contracts.mjs";

const projectId = "demo-agendamento-jm";
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
const env = await initializeTestEnvironment({ projectId, firestore: { host: "127.0.0.1", port: 8080,
  rules: await readFile(new URL("./firestore.spark.rules", import.meta.url), "utf8") } });
const future = dayOfWeek => Array.from({ length: 7 }, (_, i) => addDays(businessNow().date, i + 1)).find(date => weekday(date) === dayOfWeek);
const tue = future(2);
const items = Object.fromEntries(initialServices.map(item => [item.id, quoteItem(item)]));
const unauth = env.unauthenticatedContext().firestore();
const adminDb = env.authenticatedContext("barbeiro").firestore();
const admin = createSparkAgenda({ sdk, adminDb });
const publicApi = createSparkAgenda({ sdk, adminDb: unauth });
const data = (ref, value) => sdk.setDoc(ref, value);
const get = async (db, ...path) => (await sdk.getDocFromServer(sdk.doc(db, ...path))).data();

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await sdk.writeBatch(db).set(sdk.doc(db, "admins/barbeiro"), { active: true })
      .set(sdk.doc(db, "config/agenda"), { enabled: true }).set(sdk.doc(db, "catalogo/ativo"), { items })
      .set(sdk.doc(db, "catalogo/gestao"), { items }).commit();
  });
});
after(async () => {
  try { await env.clearFirestore(); }
  finally { await env.cleanup(); }
});

async function customer() {
  const requestKey = randomBytes(32).toString("base64url");
  const id = await sha256(`agenda-reserva:v1:${requestKey}`);
  const password = await cancellationPassword(requestKey);
  const uid = `cliente-${id.slice(0, 16)}`;
  const bookingDb = env.authenticatedContext(uid, { email: bookingEmail(id), firebase: { sign_in_provider: "password" } }).firestore();
  const api = createSparkAgenda({ sdk, adminDb: unauth, bookingDb, withIdentity: async (wanted, code, create, action) => {
    if (wanted !== id || code !== password) throw Object.assign(new Error("Comprovante inválido."), { code: "not-found" });
    return action({ uid });
  } });
  return { requestKey, id, password, uid, api, bookingDb };
}

const availability = (date = tue, serviceIds = ["corte-social"]) => publicApi.consultarDisponibilidade({ date, serviceIds });
test("folga no sábado é pública sem divulgar o motivo", async () => {
  const saturday = future(6);
  await admin.definirFolga({ date: saturday, enabled: true, reason: "informação privada" });
  const result = await publicApi.consultarDiasFechados({ dates: [tue, saturday] });
  assert.deepEqual(result, { closed: [saturday] });
  assert(!JSON.stringify(result).includes("informação privada"));
});
async function input(customer, { date = tue, startTime = "10:00", serviceIds = ["corte-social"] } = {}) {
  return { date, startTime, serviceIds, customerName: "Cliente sintético", requestKey: customer.requestKey,
    quoteVersion: (await availability(date, serviceIds)).quoteVersion };
}

test("vagas e confirmação autorizadas de terça a sexta e fechadas domingo, segunda e sábado", async () => {
  for (const day of [0, 1, 2, 3, 4, 5, 6]) {
    const date = future(day);
    const actor = await customer();
    const request = await input(actor, { date });
    const result = await availability(date);
    if (agenda.appointmentDays.includes(day)) {
      assert(result.slots.includes("10:00"));
      assert.equal((await actor.api.confirmarAgendamento(request)).status, "confirmed");
    } else {
      assert.deepEqual(result.slots, []);
      await assert.rejects(actor.api.confirmarAgendamento(request), { code: "failed-precondition" });
    }
  }
});

test("duas pessoas disputando o primeiro horário só geram uma reserva ativa", async () => {
  const a = await customer(), b = await customer();
  const [first, second] = await Promise.all([input(a), input(b)]);
  const results = await Promise.allSettled([a.api.confirmarAgendamento(first), b.api.confirmarAgendamento(second)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await admin.consultarAgenda({ date: tue })).reservations.length, 1);
  assert.equal(Object.keys((await get(unauth, "agendaDias", tue)).entries).length, 1);
});

test("duração combinada impede conflito entre inícios diferentes e libera a fronteira adjacente", async () => {
  const a = await customer();
  await a.api.confirmarAgendamento(await input(a, { serviceIds: ["corte-social", "corte-navalhado"] }));
  const result = await availability();
  assert(!result.slots.includes("11:00"));
  assert(result.slots.includes("09:00"));
  assert(result.slots.includes("12:00"));
  const b = await customer();
  await b.api.confirmarAgendamento(await input(b, { startTime: "12:00" }));
  const large = await availability(tue, ["platinado"]);
  assert(!large.slots.includes("20:00"));
});

test("idempotência preserva o comprovante e recusa mudança de solicitação", async () => {
  const actor = await customer();
  const request = await input(actor);
  const first = await actor.api.confirmarAgendamento(request);
  const second = await actor.api.confirmarAgendamento(request);
  assert.deepEqual(first, second);
  await assert.rejects(actor.api.confirmarAgendamento({ ...request, startTime: "11:00" }), { code: "already-exists" });
  assert.equal((await admin.consultarAgenda({ date: tue })).reservations.length, 1);
});

test("cancelamento pela titularidade libera a faixa e conserva o registro", async () => {
  const actor = await customer();
  const booking = await actor.api.confirmarAgendamento(await input(actor));
  await assert.rejects(actor.api.cancelarAgendamento({ date: tue, id: actor.id, cancelSecret: randomBytes(32).toString("base64url") }), { code: "not-found" });
  assert(!(await availability()).slots.includes("10:00"));
  const proof = { date: tue, id: booking.id, cancelSecret: booking.cancelSecret };
  await actor.api.cancelarAgendamento(proof);
  await actor.api.cancelarAgendamento(proof);
  assert((await availability()).slots.includes("10:00"));
  assert.equal((await admin.consultarAgenda({ date: tue })).reservations[0].status, "cancelled");
});

test("bloqueio e folga têm precedência e recusam conflito com reserva existente", async () => {
  const actor = await customer();
  await admin.definirBloqueio({ date: tue, startTime: "10:00", enabled: true });
  await assert.rejects(actor.api.confirmarAgendamento(await input(actor)), { code: "failed-precondition" });
  await admin.definirBloqueio({ date: tue, startTime: "10:00", enabled: false });
  await admin.definirFolga({ date: tue, enabled: true, reason: "Fechado" });
  assert.deepEqual((await availability()).slots, []);
  assert.equal((await admin.consultarAgenda({ listDaysOff: true })).daysOff[0].motivo, "Fechado");
  await admin.definirFolga({ date: tue, enabled: false });
  await actor.api.confirmarAgendamento(await input(actor));
  await assert.rejects(admin.definirBloqueio({ date: tue, startTime: "10:00", enabled: true }), { code: "failed-precondition" });
  await assert.rejects(admin.definirFolga({ date: tue, enabled: true }), { code: "failed-precondition" });
});

test("consulta pública tem 15 serviços e não lê cadastro inativo ou agenda privada", async () => {
  assert.equal((await publicApi.listarServicos()).services.length, 15);
  await admin.salvarServico({ ...items.pezinho, active: false });
  assert.equal((await publicApi.listarServicos()).services.length, 14);
  assert.equal((await admin.listarServicosAdmin()).services.length, 15);
  await assertFails(get(unauth, "catalogo", "gestao"));
  await assertFails(sdk.getDocsFromServer(sdk.collection(unauth, "agendamento")));
  await assertFails(sdk.getDocsFromServer(sdk.collection(unauth, "folgas")));
});

test("privacidade e autorização administrativa são impostas pelas Rules", async () => {
  const owner = await customer(), other = await customer();
  await owner.api.confirmarAgendamento(await input(owner));
  await assertFails(get(unauth, "agendamento", owner.id));
  await assertFails(get(other.bookingDb, "agendamento", owner.id));
  await assertFails(sdk.updateDoc(sdk.doc(other.bookingDb, "agendamento", owner.id), { cliente: "Outro" }));
  await assertFails(data(sdk.doc(other.bookingDb, "admins", other.uid), { active: true }));
  await assertFails(data(sdk.doc(other.bookingDb, "catalogo", "ativo"), { items: {} }));
  await assertSucceeds(get(owner.bookingDb, "agendamento", owner.id));
  const day = await get(unauth, "agendaDias", tue);
  assert(!JSON.stringify(day).includes("Cliente sintético"));
  assert(!JSON.stringify(day).includes(owner.password));
});

test("Rules verificam dias e valores mesmo quando a validação de interface não é executada", async () => {
  const actor = await customer();
  const synthetic = (date, { price = 2500, end = 630, projection = true } = {}) => {
    const day = emptyDay(date, sdk.Timestamp.fromDate(new Date(`${date}T00:00:00Z`)));
    const batch = sdk.writeBatch(actor.bookingDb);
    batch.set(sdk.doc(actor.bookingDb, "agendamento", actor.id), { id: actor.id, ownerUid: actor.uid, date,
      startMinutes: 600, endMinutes: end, totalPriceCents: price, serviceIds: ["corte-social"], serviceItems: [items["corte-social"]],
      status: "confirmed", cliente: "Cliente sintético", createdAt: sdk.serverTimestamp() });
    if (projection) batch.set(sdk.doc(actor.bookingDb, "agendaDias", date), { ...day, entries: { 600: { id: actor.id, end } }, lastStart: 600, lastId: actor.id });
    return batch.commit();
  };
  for (const closed of [0, 1, 6]) await assertFails(synthetic(future(closed)));
  await assertFails(synthetic(tue, { price: 1 }));
  await assertFails(synthetic(tue, { end: 601 }));
  await assertFails(synthetic(tue, { projection: false }));
  await assertSucceeds(synthetic(tue));
});

test("legado projetado ocupa 60 minutos e pode ser cancelado pelo barbeiro", async () => {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const day = emptyDay(tue, sdk.Timestamp.fromDate(new Date(`${tue}T00:00:00Z`)));
    await sdk.writeBatch(db).set(sdk.doc(db, "agendamento", "documento-legado"), { cliente: "Legado sintético",
      dia: legacyDay(tue), horario: "10:00", servicos: "Corte", total: 25, sparkDate: tue, sparkStart: 600 })
      .set(sdk.doc(db, "agendaDias", tue), { ...day, entries: { 600: { id: "documento-legado", end: 660 } } }).commit();
  });
  assert(!(await availability()).slots.includes("10:00"));
  assert.equal((await admin.consultarAgenda({ date: tue })).reservations[0].endTime, "11:00");
  await admin.cancelarComoBarbeiro({ date: tue, id: "documento-legado" });
  assert((await availability()).slots.includes("10:00"));
});

test("dia fechado preserva e permite cancelar reservas legadas de duração desconhecida", async () => {
  const id = "legado-sem-duracao";
  const day = emptyDay(tue, sdk.Timestamp.fromDate(new Date(`${tue}T00:00:00Z`)));
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await sdk.writeBatch(db).set(sdk.doc(db, "agendamento", id), { dia: legacyDay(tue), horario: "09:00",
      sparkDate: tue, sparkStart: 540 }).set(sdk.doc(db, "folgas", tue), { date: tue, motivo: "Duração a confirmar" })
      .set(sdk.doc(db, "agendaDias", tue), { ...day, off: true, entries: { 540: { id, end: null } } }).commit();
  });
  assert.deepEqual((await availability()).slots, []);
  assert.equal((await admin.consultarAgenda({ date: tue })).reservations[0].endTime, null);
  await assert.rejects(admin.definirFolga({ date: tue, enabled: false }), /atendimento confirmado/);
  await assertFails(sdk.writeBatch(adminDb).delete(sdk.doc(adminDb, "folgas", tue))
    .update(sdk.doc(adminDb, "agendaDias", tue), { off: false }).commit());
  await admin.cancelarComoBarbeiro({ date: tue, id });
  assert.equal((await get(adminDb, "agendamento", id)).status, "cancelled");
  assert.deepEqual((await availability()).slots, []);
});

test("falha fechada antes de habilitar o corte de versão", async () => {
  const actor = await customer();
  const request = await input(actor);
  await env.withSecurityRulesDisabled(context => data(sdk.doc(context.firestore(), "config/agenda"), { enabled: false }));
  await assert.rejects(availability(), { code: "unavailable" });
  await assert.rejects(actor.api.confirmarAgendamento(request), { code: "unavailable" });
});

test("consulta e Rules aceitam 30 itens distintos quando cabem na agenda", async () => {
  const list = Array.from({ length: 30 }, (_, i) => quoteItem({ ...items.pezinho, id: `ensaio-${i}`, priceCents: 100, durationMinutes: 1 }));
  await env.withSecurityRulesDisabled(context => data(sdk.doc(context.firestore(), "catalogo/ativo"),
    { items: Object.fromEntries(list.map(item => [item.id, item])) }));
  const actor = await customer();
  const result = await actor.api.confirmarAgendamento(await input(actor, { serviceIds: list.map(item => item.id) }));
  assert.equal(result.totalPriceCents, 3000);
  assert.equal(result.totalDurationMinutes, 30);
});

test("corridas com bloqueio e folga usam o mesmo documento do dia", async () => {
  for (const [date, change] of [[tue, () => admin.definirBloqueio({ date: tue, startTime: "10:00", enabled: true })],
    [future(3), () => admin.definirFolga({ date: future(3), enabled: true })]]) {
    const actor = await customer();
    const request = await input(actor, { date });
    const outcomes = await Promise.allSettled([actor.api.confirmarAgendamento(request), change()]);
    assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  }
});
