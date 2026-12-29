import assert from "node:assert/strict";
import { test } from "node:test";
import { planProjection } from "./tools/spark-projection.mjs";

const date = "2030-01-08";
const legacy = { id: "Sj3kP7Mqd1VHxos59LaB", dia: "TER 8/1/2030", horario: "10:00", cliente: "Cliente sintético" };

test("projeção compatível mantém IDs e acrescenta apenas a posição do legado", () => {
  const { days, patches } = planProjection({ reservations: [legacy], blocks: [], daysOff: [] }, date);
  assert.equal(days[0].entries[600].id, legacy.id);
  assert.equal(days[0].entries[600].end, 660);
  assert.deepEqual(patches, [{ id: legacy.id, sparkDate: date, sparkStart: 600 }]);
  assert(!JSON.stringify(days).includes(legacy.cliente));
});

test("projeção exige resolução humana de sobreposição ou de folga incompatível", () => {
  assert.throws(() => planProjection({ reservations: [legacy, { ...legacy, id: "Dq7h92srFP1Zo8CFqTem" }], blocks: [], daysOff: [] }, date), /sobreposta/);
  assert.throws(() => planProjection({ reservations: [legacy], blocks: [], daysOff: [{ date }] }, date), /incompatíveis/);
  assert.throws(() => planProjection({ reservations: [{ ...legacy, id: "nomeDoCliente" }], blocks: [], daysOff: [] }, date), /privacidade/);
});

test("dados ambíguos são sinalizados ou rejeitados e durações explícitas são preservadas", () => {
  const make = reservation => planProjection({ reservations: [reservation], blocks: [], daysOff: [] }, date);
  assert.equal(make(legacy).warnings.length, 1);
  assert.equal(make({ ...legacy, startMinutes: 600, endMinutes: 690 }).days[0].entries[600].end, 690);
  assert.throws(() => make({ ...legacy, date, dia: "QUA 9/1/2030" }), /Datas conflitantes/);
  assert.throws(() => make({ ...legacy, startMinutes: 660 }), /Horários conflitantes/);
  assert.throws(() => make({ ...legacy, status: "pendente" }), /Status/);
  assert.throws(() => planProjection({ reservations: [], blocks: [{ date, horario: "12:00" }, { date, horario: "12:00" }], daysOff: [] }, date), /sobreposto/);
});
