import assert from "node:assert/strict";
import { test } from "node:test";
import { latestRequest } from "./frontend/ui.mjs";
import * as rules from "./agenda.mjs";

const date = "2026-12-10";
const now = { date, minutes: 8 * 60 };
const emptyDay = { reservations: [], blocks: [], dayOff: false };
const slots = (day = {}, duration = 60, clock = now, targetDate = date) =>
  rules.availableSlots(targetDate, duration, { ...emptyDay, ...day }, clock);

test("10:00–11:00 blocks 10:00 and allows adjacent intervals", () => {
  const result = slots({ reservations: [{ startMinutes: 600, endMinutes: 660 }] });
  assert(!result.includes(600));
  assert(result.includes(540));
  assert(result.includes(660));
});

test("10:00–11:30 blocks any overlapping start, including earlier starts", () => {
  const result = slots({ reservations: [{ startMinutes: 600, endMinutes: 690 }] }, 90);
  assert.deepEqual(result.slice(0, 2), [720, 780]);
});

test("the last start depends on the duration and the closing time", () => {
  assert(!rules.fitsBusinessHours(1260, 90));
  assert(rules.fitsBusinessHours(1260, 60));
  assert.equal(rules.generateSlots(90).at(-1), 1200);
  assert.equal(rules.totalDuration([{ nome: "Corte" }, { nome: "Barba" }]), 120);
});

test("past times disappear according to the São Paulo clock", () => {
  const clock = rules.businessNow(new Date("2026-12-10T13:00:00Z"));
  assert.deepEqual(clock, { date, minutes: 600 });
  assert.equal(slots({}, 60, clock)[0], 660);
  assert.deepEqual(slots({}, 60, clock, "2026-12-09"), []);
  assert.equal(rules.businessNow(new Date("2026-12-10T02:59:00Z")).date, "2026-12-09");
  assert.equal(rules.businessNow(new Date("2026-12-10T03:00:00Z")).date, date);
});

test("days off and days without appointments have no slots", () => {
  assert.deepEqual(slots({ dayOff: true }), []);
  for (const closed of ["2026-12-12", "2026-12-13", "2026-12-14"]) {
    assert.deepEqual(slots({}, 60, now, closed), []);
  }
});

test("manual blocks prevent reservations that overlap", () => {
  const result = slots({ blocks: [{ horario: "10:00" }] }, 120);
  assert(!result.includes(540));
  assert(!result.includes(600));
  assert(result.includes(660));
});

test("a descrição distingue início reservado, bloqueio, duração incompatível e horário passado", () => {
  const schedule = {
    reservations: [{ startMinutes: 600, endMinutes: 620 }],
    blocks: [{ horario: "12:00" }],
    dayOff: false
  };
  const result = new Map(rules.describeSlots(date, 90, schedule, now).map(slot => [slot.time, slot]));
  assert.deepEqual(result.get("09:00"), { time: "09:00", state: "occupied", reason: "duration" });
  assert.deepEqual(result.get("10:00"), { time: "10:00", state: "occupied" });
  assert.deepEqual(result.get("11:00"), { time: "11:00", state: "unavailable", reason: "duration" });
  assert.deepEqual(result.get("12:00"), { time: "12:00", state: "unavailable", reason: "blocked" });
  assert.deepEqual(result.get("13:00"), { time: "13:00", state: "available" });
  assert.deepEqual(result.get("21:00"), { time: "21:00", state: "unavailable", reason: "duration" });

  const current = rules.businessNow(new Date("2026-12-10T12:00:00Z"));
  assert.deepEqual(rules.describeSlots(date, 60, emptyDay, current)[0],
    { time: "09:00", state: "unavailable", reason: "past" });
  assert.deepEqual(rules.describeSlots(date, 60, { ...emptyDay, dayOff: true }, now)[0],
    { time: "09:00", state: "unavailable" });
});

test("cancelled reservations are ignored, including legacy records marked cancelled", () => {
  assert(slots({ reservations: [{ horario: "10:00", status: "cancelled" }] }).includes(600));
});

test("legacy reservations occupy exactly 60 minutes and use the original label", () => {
  assert.deepEqual(rules.reservationInterval({ horario: "10:00" }), { startMinutes: 600, endMinutes: 660 });
  assert.equal(rules.legacyDay(date), "QUI 10/12/2026");
  assert.equal(rules.dateFromLegacy("QUI 10/12/2026"), date);
});

test("a failed availability query clears the grid immediately and leaves it disabled", async () => {
  let reject;
  let slots = ["10:00"];
  let disabled = false;
  let message;
  const request = latestRequest({
    clear() { slots = []; disabled = true; },
    show(data) { slots = data; disabled = false; },
    fail() { message = "Não foi possível consultar"; }
  });
  const loading = request.run(() => new Promise((_, fail) => { reject = fail; }));
  assert.deepEqual(slots, []);
  assert.equal(disabled, true);
  reject(new Error("offline"));
  await loading;
  assert.deepEqual(slots, []);
  assert.equal(disabled, true);
  assert.match(message, /Não foi possível consultar/);
});

test("a late response cannot replace the selected day's grid", async () => {
  const pending = new Map();
  let visible;
  const request = latestRequest({
    clear() { visible = []; },
    show(data) { visible = data; },
    fail(error) { throw error; }
  });
  const fetchSlots = date => new Promise(resolve => { pending.set(date, resolve); });
  const first = request.run(() => fetchSlots(date));
  const second = request.run(() => fetchSlots("2026-12-11"));
  pending.get("2026-12-11")(["11:00"]);
  await second;
  pending.get(date)(["10:00"]);
  await first;
  assert.deepEqual(visible, ["11:00"]);
});

for (const competingStart of [600, 660]) {
  test(`concurrent confirmations at 10:00 and ${rules.toTime(competingStart)} produce one booking (simulated Firestore)`, async () => {
    const reservations = [];
    let version = 0;
    let retries = 0;
    async function run(callback) {
      for (;;) {
        let readVersion;
        let nextVersion;
        let nextBooking;
        const result = await callback({
          async get() {
            readVersion = version;
            return { data: () => ({ version: readVersion }) };
          },
          set(_, value) { nextVersion = value.version; },
          create(value) { nextBooking = value; }
        });
        if (version !== readVersion) { retries++; continue; }
        reservations.push(nextBooking);
        version = nextVersion;
        return result;
      }
    }
    const book = (startMinutes, duration) => rules.withDayTransaction(run, "guard", async transaction => {
      if (!slots({ reservations }, duration).includes(startMinutes)) throw new Error("Horário indisponível");
      transaction.create({ startMinutes, endMinutes: startMinutes + duration });
    });
    const results = await Promise.allSettled([book(600, 120), book(competingStart, 60)]);
    assert.equal(retries, 1);
    assert.equal(version, 1);
    assert.equal(reservations.length, 1);
    assert.equal(results.filter(result => result.status === "rejected").length, 1);
    assert.match(results.find(result => result.status === "rejected").reason.message, /Horário indisponível/);
  });
}
