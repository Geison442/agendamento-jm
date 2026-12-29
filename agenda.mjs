export const agenda = Object.freeze({
  timezone: "America/Sao_Paulo",
  appointmentDays: Object.freeze([2, 3, 4, 5]),
  walkInDay: 6,
  opening: "09:00",
  closing: "22:00",
  slotMinutes: 60,
  legacyMinutes: 60,
  blockMinutes: 60,
  serviceMinutes: Object.freeze({
    "Corte": 60,
    "Corte Social": 60,
    "Corte + Cavanhaque": 60,
    "Corte + Barba": 60,
    "Corte + Pigmentação": 60,
    "Barba": 60,
    "Sobrancelha": 60,
    "Pezinho": 60,
  }),
});

const weekdays = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SAB"];
const businessClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: agenda.timezone,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function toMinutes(time) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) && time !== "24:00") return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function toTime(minutes) {
  const pad = value => String(value).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function businessNow(now = new Date()) {
  const parts = Object.fromEntries(businessClock.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: toMinutes(`${parts.hour}:${parts.minute}`) };
}

export function addDays(date, days) {
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function legacyDay(date) {
  const [year, month, day] = date.split("-").map(Number);
  return `${weekdays[weekday(date)]} ${day}/${month}/${year}`;
}

export function dateFromLegacy(day) {
  const [, date] = day.split(" ");
  const [d, m, y] = date.split("/");
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

export function totalDuration(services, durations = agenda.serviceMinutes) {
  return services.reduce((sum, { nome }) => {
    const minutes = Object.hasOwn(durations, nome) ? durations[nome] : NaN;
    if (!Number.isInteger(minutes) || minutes <= 0) throw new Error("Duração de serviço inválida.");
    return sum + minutes;
  }, 0);
}

export function overlaps(first, second) {
  return first.startMinutes < second.endMinutes && second.startMinutes < first.endMinutes;
}

export function fitsBusinessHours(start, duration, config = agenda) {
  return Number.isInteger(start) && Number.isInteger(duration) && duration > 0
    && start >= toMinutes(config.opening) && start + duration <= toMinutes(config.closing);
}

export function generateSlots(duration, config = agenda) {
  const slots = [];
  for (let start = toMinutes(config.opening); fitsBusinessHours(start, duration, config); start += config.slotMinutes) {
    slots.push(start);
  }
  return slots;
}

export function filterPastSlots(slots, date, now) {
  if (date < now.date) return [];
  return date === now.date ? slots.filter(start => start > now.minutes) : slots;
}

export function reservationInterval(record) {
  if (record.status === "cancelled") return null;
  const startMinutes = record.startMinutes ?? toMinutes(record.horario);
  const endMinutes = record.endMinutes ?? startMinutes + agenda.legacyMinutes;
  return checkedInterval(startMinutes, endMinutes);
}

export function blockInterval(record) {
  const startMinutes = toMinutes(record.horario);
  return checkedInterval(startMinutes, startMinutes + agenda.blockMinutes);
}

function checkedInterval(startMinutes, endMinutes) {
  if (!Number.isInteger(startMinutes) || !Number.isInteger(endMinutes)
    || startMinutes < 0 || endMinutes > 1440 || startMinutes >= endMinutes) {
    throw new Error("Intervalo armazenado inválido.");
  }
  return { startMinutes, endMinutes };
}

export function availableSlots(date, duration, { reservations, blocks, dayOff }, now) {
  if (dayOff || !agenda.appointmentDays.includes(weekday(date))) return [];
  const occupied = [...reservations.map(reservationInterval).filter(Boolean), ...blocks.map(blockInterval)];
  return filterPastSlots(generateSlots(duration), date, now).filter(startMinutes =>
    !occupied.some(interval => overlaps(interval, { startMinutes, endMinutes: startMinutes + duration }))
  );
}

export function describeSlots(date, duration, schedule, now) {
  const grid = generateSlots(1);
  if (schedule.dayOff || !agenda.appointmentDays.includes(weekday(date))) {
    return grid.map(start => ({ time: toTime(start), state: "unavailable" }));
  }

  const free = new Set(availableSlots(date, duration, schedule, now));
  const future = new Set(filterPastSlots(grid, date, now));
  const reserved = schedule.reservations.map(reservationInterval).filter(Boolean);
  const blocked = schedule.blocks.map(blockInterval);
  return grid.map(start => {
    const time = toTime(start);
    if (free.has(start)) return { time, state: "available" };
    if (!future.has(start)) return { time, state: "unavailable", reason: "past" };
    if (!fitsBusinessHours(start, duration)) return { time, state: "unavailable", reason: "duration" };

    const containsStart = interval => interval.startMinutes <= start && start < interval.endMinutes;
    if (reserved.some(containsStart)) return { time, state: "occupied" };

    // Keep the original state for existing clients. The reason distinguishes an
    // occupied start from a free start whose interval crosses a later restriction.
    const candidate = { startMinutes: start, endMinutes: start + duration };
    const state = reserved.some(interval => overlaps(interval, candidate)) ? "occupied" : "unavailable";
    const reason = blocked.some(containsStart) ? "blocked" : "duration";
    return { time, state, reason };
  });
}

export function withDayTransaction(run, guard, operation) {
  return run(async transaction => {
    // Read before querying the agenda. Every agenda mutation advances this version.
    const snapshot = await transaction.get(guard);
    const result = await operation(transaction);
    transaction.set(guard, { version: (snapshot.data()?.version ?? 0) + 1 });
    return result;
  });
}
