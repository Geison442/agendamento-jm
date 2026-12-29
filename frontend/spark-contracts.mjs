import { addDays, businessNow, toMinutes } from "../agenda.mjs";

export const bookingHorizonDays = 14;

export class AgendaError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export function expectValue(condition, message) {
  if (!condition) throw new AgendaError("invalid-argument", message);
}

export function dateValue(value) {
  expectValue(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value), "Data inválida.");
  const parsed = new Date(`${value}T00:00:00Z`);
  expectValue(!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value, "Data inválida.");
  return value;
}

export function publicDate(date, now = businessNow()) {
  if (date < now.date || date > addDays(now.date, bookingHorizonDays - 1)) {
    throw new AgendaError("failed-precondition", "Data fora da janela de agendamento.");
  }
}

export function startValue(value) {
  const minutes = toMinutes(value);
  expectValue(Number.isInteger(minutes), "Horário inválido.");
  return minutes;
}

export function textValue(value, max, label, optional = false) {
  expectValue(typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value), `${label} inválido.`);
  const text = value.trim().normalize("NFC");
  expectValue(optional || text.length > 0, `${label} inválido.`);
  return text;
}

export function identifier(value) {
  expectValue(typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) && !/^__.*__$/.test(value), "Identificador inválido.");
  return value;
}

export function keyValue(value) {
  expectValue(typeof value === "string" && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value), "Comprovante inválido.");
  return value;
}

export function serviceIds(value) {
  expectValue(Array.isArray(value) && value.length > 0 && value.length <= 30 && new Set(value).size === value.length,
    "Selecione serviços válidos, sem repetições.");
  return value.map(identifier).sort();
}

function integer(value, min, max, label) {
  expectValue(Number.isSafeInteger(value) && value >= min && value <= max, `${label} deve estar entre ${min} e ${max}.`);
  return value;
}

export function validateService(input, id) {
  expectValue(typeof input.active === "boolean", "Informe a visibilidade do serviço.");
  return {
    id, name: textValue(input.name, 100, "Nome"), description: textValue(input.description, 500, "Descrição", true),
    category: textValue(input.category, 80, "Categoria"), priceCents: integer(input.priceCents, 0, 10000000, "Preço em centavos"),
    durationMinutes: integer(input.durationMinutes, 1, 780, "Duração em minutos"), active: input.active,
    displayOrder: integer(input.displayOrder, 0, 1000000, "Ordem")
  };
}

export const quoteItem = item => ({ ...item, quoteUnit: item.priceCents * 100000 + item.durationMinutes });

export const serviceSnapshot = ({ id, name, priceCents, durationMinutes }) => ({
  id, nome: name, preco: priceCents / 100, priceCents, durationMinutes
});

const digest = value => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
export async function sha256(value) {
  return Array.from(new Uint8Array(await digest(value)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function cancellationPassword(requestKey) {
  const bytes = new Uint8Array(await digest(`agenda-prova-spark:v1:${requestKey}`));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function makeQuote(items, ids, expectedVersion) {
  const selected = ids.map(id => Object.hasOwn(items, id) ? items[id] : undefined);
  const changed = () => new AgendaError("failed-precondition", "O catálogo mudou. Revise os serviços, o preço e a duração.", "catalog-changed");
  if (selected.some(item => !item?.active)) throw changed();
  const services = selected.map(serviceSnapshot);
  const quoteVersion = await sha256(JSON.stringify(services));
  if (expectedVersion !== undefined && expectedVersion !== quoteVersion) throw changed();
  return { selected, services, quoteVersion, totalPriceCents: services.reduce((sum, item) => sum + item.priceCents, 0),
    totalDurationMinutes: services.reduce((sum, item) => sum + item.durationMinutes, 0) };
}
