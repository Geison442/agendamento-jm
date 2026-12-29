import { agenda, dateFromLegacy, generateSlots, legacyDay, reservationInterval, overlaps, toMinutes } from "../agenda.mjs";
import { dateValue } from "../frontend/spark-contracts.mjs";

const starts = new Set(generateSlots(1));

function storedDate(value, label) {
  if (value) {
    const date = dateValue(value);
    if (label && legacyDay(date) !== label) throw new Error(`Datas conflitantes em ${date}.`);
    return date;
  }
  const date = dateValue(dateFromLegacy(label));
  if (legacyDay(date) !== label) throw new Error("Rótulo legado incompatível com a data.");
  return date;
}

// Pure cutover check. It accepts an already authorized and normalized local snapshot
// and never loads credentials or performs I/O. Keep the input outside the repository.
export function planProjection({ reservations, blocks, daysOff }, from) {
  dateValue(from);
  const dates = new Map();
  const patches = [];
  const holidays = [];
  const warnings = [];

  function dayFor(date) {
    if (!dates.has(date)) dates.set(date, { date, day: `${date}T00:00:00.000Z`, entries: {}, blocks: {}, off: false, lastId: "", lastStart: 0 });
    return dates.get(date);
  }

  for (const record of reservations) {
    if (record.status === "cancelled") continue;
    const date = storedDate(record.date, record.dia);
    if (date < from) continue;
    if (record.status !== undefined && record.status !== "confirmed") throw new Error(`Status de reserva ambíguo em ${date}.`);
    const id = record.id;
    if (typeof id !== "string" || !/^(?:[A-Za-z0-9]{20}|[a-f0-9]{64})$/.test(id)) {
      throw new Error(`Identificador legado exige conferência de privacidade em ${date}.`);
    }
    const interval = reservationInterval(record);
    const { startMinutes: start, endMinutes: end } = interval;
    if (record.startMinutes !== undefined && record.horario !== undefined && toMinutes(record.horario) !== start) throw new Error(`Horários conflitantes em ${date}.`);
    if (record.endMinutes === undefined) warnings.push({ date, start, issue: "duração presumida de 60 minutos; confirmar com o barbeiro" });
    const day = dayFor(date);
    if (!starts.has(start) || end > toMinutes(agenda.closing)
      || Object.entries(day.entries).some(([minute, entry]) => overlaps(interval, { startMinutes: Number(minute), endMinutes: entry.end }))) {
      throw new Error(`Reserva futura fora da grade ou sobreposta em ${date}.`);
    }
    day.entries[start] = { id, end };
    if (record.date !== date || record.startMinutes !== start) patches.push({ id, sparkDate: date, sparkStart: start });
  }

  for (const record of blocks) {
    const date = storedDate(record.date, record.dia);
    if (date < from) continue;
    const start = toMinutes(record.horario);
    const day = dayFor(date);
    const interval = { startMinutes: start, endMinutes: start + agenda.blockMinutes };
    if (!starts.has(start) || day.blocks[start] || Object.entries(day.entries).some(([minute, entry]) => overlaps(interval, { startMinutes: Number(minute), endMinutes: entry.end }))) {
      throw new Error(`Bloqueio futuro fora da grade ou sobreposto em ${date}.`);
    }
    day.blocks[start] = true;
  }

  for (const record of daysOff) {
    const date = storedDate(record.date, record.data);
    if (date < from) continue;
    const day = dayFor(date);
    if (day.off || Object.keys(day.entries).length) throw new Error(`Folgas duplicadas ou incompatíveis em ${date}.`);
    const motivo = record.motivo ?? "";
    if (typeof motivo !== "string" || motivo.length > 160) throw new Error(`Motivo legado inválido em ${date}.`);
    day.off = true;
    holidays.push({ date, motivo });
  }
  return { days: [...dates.values()], patches, holidays, warnings };
}
