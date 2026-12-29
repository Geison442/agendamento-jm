import { agenda, availableSlots, businessNow, describeSlots, generateSlots, legacyDay, overlaps,
  reservationInterval, toTime } from "../agenda.mjs";
import { AgendaError, cancellationPassword, dateValue, expectValue, identifier, keyValue, makeQuote, publicDate, quoteItem,
  serviceIds, serviceSnapshot, sha256, startValue, textValue, validateService } from "./spark-contracts.mjs";

const emptyItems = Object.freeze({});

export function bookingEmail(id) { return `${id}@reserva.invalid`; }

export function emptyDay(date, timestamp) {
  return { date, day: timestamp, entries: {}, blocks: {}, off: false, lastId: "", lastStart: 0 };
}

function schedule(day) {
  return { reservations: Object.entries(day.entries).filter(([, { end }]) => end !== null)
    .map(([start, { end }]) => ({ startMinutes: Number(start), endMinutes: end })),
    blocks: Object.keys(day.blocks).map(start => ({ horario: toTime(Number(start)) })), dayOff: day.off };
}

function failure(code, message) { return new AgendaError(code, message); }

function response(booking, cancelSecret) {
  return { id: booking.id, date: booking.date, status: booking.status,
    startTime: toTime(booking.startMinutes), endTime: toTime(booking.endMinutes),
    totalDurationMinutes: booking.endMinutes - booking.startMinutes, totalPriceCents: booking.totalPriceCents,
    services: booking.serviceItems.map(serviceSnapshot), cancelSecret };
}

function privateBooking(snapshot, day) {
  const data = snapshot.data();
  const interval = reservationInterval({ ...data, status: "confirmed" });
  const entry = day.entries[interval.startMinutes];
  const end = entry?.id === snapshot.id ? entry.end : data.endMinutes;
  return { id: snapshot.id, cliente: data.cliente ?? "", horario: toTime(interval.startMinutes),
    endTime: end == null ? null : toTime(end), total: data.totalPriceCents === undefined ? (data.total ?? 0) : data.totalPriceCents / 100,
    servicos: data.serviceItems?.map(serviceSnapshot) ?? data.servicos ?? "", status: data.status ?? "confirmed" };
}

function presentation(items, admin) {
  const services = Object.values(items).filter(item => admin || item.active).sort((a, b) =>
    a.displayOrder - b.displayOrder || a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id))
    .map(({ quoteUnit, ...item }) => item);
  return { services, categories: [...new Set(services.map(item => item.category))].sort((a, b) => a.localeCompare(b, "pt-BR")) };
}

export function createSparkAgenda({ sdk, adminDb, bookingDb, withIdentity }) {
  const { doc, collection, query, where, getDocFromServer, getDocsFromServer, runTransaction, Timestamp, serverTimestamp } = sdk;
  const dayRef = (db, date) => doc(db, "agendaDias", date);
  const empty = date => emptyDay(date, Timestamp.fromDate(new Date(`${date}T00:00:00Z`)));
  const settingsRef = db => doc(db, "config", "agenda");
  const catalogRef = (db, admin = false) => doc(db, "catalogo", admin ? "gestao" : "ativo");
  const recordRef = (db, id) => doc(db, "agendamento", id);

  function ensureOpen(config) {
    if (config.data()?.enabled !== true) throw failure("unavailable", "Agendamento online temporariamente indisponível.");
  }

  async function consultarDiasFechados(input) {
    expectValue(Array.isArray(input.dates) && input.dates.length > 0 && input.dates.length <= 14, "Datas inválidas.");
    const dates = input.dates.map(dateValue);
    dates.forEach(date => publicDate(date));
    const days = await Promise.all(dates.map(date => getDocFromServer(dayRef(adminDb, date))));
    return { closed: dates.filter((_, index) => days[index].data()?.off === true) };
  }

  async function consultarDisponibilidade(input) {
    const date = dateValue(input.date);
    publicDate(date);
    const [day, catalog, config] = await Promise.all([
      getDocFromServer(dayRef(adminDb, date)), getDocFromServer(catalogRef(adminDb)), getDocFromServer(settingsRef(adminDb))
    ]);
    ensureOpen(config);
    const { selected, ...quote } = await makeQuote(catalog.data()?.items ?? emptyItems, serviceIds(input.serviceIds));
    const slotStates = describeSlots(date, quote.totalDurationMinutes, schedule(day.data() ?? empty(date)), businessNow());
    return { date, timezone: agenda.timezone, ...quote, slotStates,
      slots: slotStates.filter(item => item.state === "available").map(item => item.time) };
  }

  async function confirmarAgendamento(input) {
    const date = dateValue(input.date);
    const start = startValue(input.startTime);
    const ids = serviceIds(input.serviceIds);
    const customer = textValue(input.customerName, 100, "Nome");
    const requestKey = keyValue(input.requestKey);
    expectValue(typeof input.quoteVersion === "string" && /^[0-9a-f]{64}$/.test(input.quoteVersion), "Consulte o catálogo antes de confirmar.");
    const [id, password] = await Promise.all([sha256(`agenda-reserva:v1:${requestKey}`), cancellationPassword(requestKey)]);
    const config = await getDocFromServer(settingsRef(adminDb));
    ensureOpen(config);
    return withIdentity(id, password, true, user => runTransaction(bookingDb, async transaction => {
      const ref = recordRef(bookingDb, id);
      const prior = await transaction.get(ref);
      if (prior.exists()) {
        const item = prior.data();
        if (item.date !== date || item.startMinutes !== start || item.cliente !== customer
          || JSON.stringify(item.serviceIds) !== JSON.stringify(ids)) {
          throw failure("already-exists", "Chave já usada com outra solicitação.");
        }
        return response(item, password);
      }
      publicDate(date);
      const dayDoc = dayRef(bookingDb, date);
      const [daySnapshot, catalog, currentSettings] = await Promise.all([
        transaction.get(dayDoc), transaction.get(catalogRef(bookingDb)), transaction.get(settingsRef(bookingDb))
      ]);
      ensureOpen(currentSettings);
      const quote = await makeQuote(catalog.data()?.items ?? emptyItems, ids, input.quoteVersion);
      const day = daySnapshot.data() ?? empty(date);
      if (!availableSlots(date, quote.totalDurationMinutes, schedule(day), businessNow()).includes(start)) {
        throw failure("failed-precondition", "Horário indisponível.");
      }
      const end = start + quote.totalDurationMinutes;
      const record = { id, ownerUid: user.uid, date, startMinutes: start, endMinutes: end, totalPriceCents: quote.totalPriceCents,
        serviceIds: ids, serviceItems: quote.selected, status: "confirmed", cliente: customer, createdAt: serverTimestamp() };
      transaction.set(ref, record);
      transaction.set(dayDoc, { ...day, entries: { ...day.entries, [start]: { id, end } }, lastId: id, lastStart: start });
      return response(record, password);
    }));
  }

  async function cancel(db, date, id) {
    return runTransaction(db, async transaction => {
      const ref = recordRef(db, id);
      const record = (await transaction.get(ref)).data();
      if (!record || (record.sparkDate ?? record.date) !== date) {
        throw failure("not-found", "Reserva ou comprovante inválido.");
      }
      if (record.status === "cancelled") return { id, status: "cancelled" };
      const start = record.sparkStart ?? record.startMinutes;
      const pointer = dayRef(db, date);
      const day = (await transaction.get(pointer)).data();
      if (day?.entries[start]?.id !== id) throw failure("failed-precondition", "A reserva precisa ser conferida no histórico antes de cancelar.");
      const entries = { ...day.entries };
      delete entries[start];
      transaction.update(ref, { status: "cancelled", cancelledAt: serverTimestamp() });
      transaction.set(pointer, { ...day, entries, lastId: id, lastStart: start });
      return { id, status: "cancelled" };
    });
  }

  function cancelarAgendamento(input) {
    const date = dateValue(input.date);
    expectValue(typeof input.id === "string" && /^[0-9a-f]{64}$/.test(input.id), "Comprovante inválido.");
    return withIdentity(input.id, keyValue(input.cancelSecret), false, () => cancel(bookingDb, date, input.id));
  }

  async function consultarAgenda(input) {
    if (input.listDaysOff === true) {
      const snapshot = await getDocsFromServer(collection(adminDb, "folgas"));
      const byDate = new Map(snapshot.docs.filter(item => item.id === item.data().date)
        .map(item => [item.data().date, item.data().motivo ?? ""]));
      return { daysOff: [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, motivo]) => ({ date, motivo })) };
    }
    const date = dateValue(input.date);
    const reservations = collection(adminDb, "agendamento");
    const [daySnap, modern, legacy, dayOff] = await Promise.all([
      getDocFromServer(dayRef(adminDb, date)), getDocsFromServer(query(reservations, where("date", "==", date))),
      getDocsFromServer(query(reservations, where("dia", "==", legacyDay(date)))),
      getDocFromServer(doc(adminDb, "folgas", date))
    ]);
    const day = daySnap.data() ?? empty(date);
    const unique = new Map([...legacy.docs, ...modern.docs].map(item => [item.id, item]));
    return { date, reservations: [...unique.values()].map(item => privateBooking(item, day)).sort((a, b) => a.horario.localeCompare(b.horario)),
      blocks: schedule(day).blocks, daysOff: day.off ? [{ motivo: dayOff.data()?.motivo ?? "" }] : [] };
  }

  async function salvarServico(input) {
    const id = input.id === undefined ? doc(collection(adminDb, "catalogo")).id : identifier(input.id);
    const item = quoteItem(validateService(input, id));
    return runTransaction(adminDb, async transaction => {
      const ref = catalogRef(adminDb, true);
      const current = (await transaction.get(ref)).data()?.items ?? emptyItems;
      if (input.id !== undefined && !Object.hasOwn(current, id)) throw failure("not-found", "Serviço não encontrado.");
      const items = { ...current, [id]: item };
      const active = Object.fromEntries(Object.entries(items).filter(([, service]) => service.active));
      transaction.set(ref, { items });
      transaction.set(catalogRef(adminDb), { items: active });
      return { id };
    });
  }

  function definirBloqueio(input) {
    const date = dateValue(input.date);
    const start = startValue(input.startTime);
    expectValue(typeof input.enabled === "boolean" && generateSlots(agenda.blockMinutes).includes(start), "Bloqueio inválido.");
    return runTransaction(adminDb, async transaction => {
      const ref = dayRef(adminDb, date);
      const day = (await transaction.get(ref)).data() ?? empty(date);
      if (input.enabled === Object.hasOwn(day.blocks, start)) return { date, startTime: input.startTime, enabled: input.enabled };
      const interval = { startMinutes: start, endMinutes: start + agenda.blockMinutes };
      if (input.enabled && (Object.values(day.entries).some(entry => entry.end === null)
        || schedule(day).reservations.some(record => overlaps(record, interval)))) {
        throw failure("failed-precondition", "Já há um atendimento confirmado nesse horário.");
      }
      const blocks = { ...day.blocks };
      if (input.enabled) blocks[start] = true;
      else delete blocks[start];
      transaction.set(ref, { ...day, blocks, lastId: "", lastStart: start });
      return { date, startTime: input.startTime, enabled: input.enabled };
    });
  }

  function definirFolga(input) {
    const date = dateValue(input.date);
    expectValue(typeof input.enabled === "boolean", "Folga inválida.");
    const motivo = textValue(input.reason ?? "", 160, "Motivo", true);
    return runTransaction(adminDb, async transaction => {
      const ref = dayRef(adminDb, date);
      const day = (await transaction.get(ref)).data() ?? empty(date);
      if (day.off === input.enabled) return { date, enabled: input.enabled };
      if (Object.keys(day.entries).length) throw failure("failed-precondition", "Há atendimento confirmado nesse dia.");
      const leave = doc(adminDb, "folgas", date);
      if (input.enabled) transaction.set(leave, { date, motivo });
      else transaction.delete(leave);
      transaction.set(ref, { ...day, off: input.enabled, lastId: "", lastStart: 0 });
      return { date, enabled: input.enabled };
    });
  }

  const list = async admin => presentation((await getDocFromServer(catalogRef(adminDb, admin))).data()?.items ?? emptyItems, admin);
  return { listarServicos: () => list(false), listarServicosAdmin: () => list(true), consultarDisponibilidade, consultarDiasFechados,
    confirmarAgendamento, cancelarAgendamento, consultarAgenda, salvarServico, definirBloqueio, definirFolga,
    cancelarComoBarbeiro: input => cancel(adminDb, dateValue(input.date), identifier(input.id)) };
}
