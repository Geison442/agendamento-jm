import { toMinutes } from "../agenda.mjs";

export const bookingHorizonDays = 14;

export class AgendaError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

function invalid(message) {
  throw new AgendaError("invalid-argument", message);
}

export function fields(input, allowed) {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some(key => !allowed.includes(key))) {
    invalid("Campos da solicitação inválidos.");
  }
}

export function dateValue(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid("Data inválida.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) invalid("Data inválida.");
  return value;
}

export function startValue(value) {
  if (typeof value !== "string" || value.length !== 5 || !Number.isInteger(toMinutes(value))) {
    invalid("Horário inválido.");
  }
  return toMinutes(value);
}

export function textValue(value, max, label) {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) invalid(`${label} inválido.`);
  const text = value.trim().normalize("NFC");
  if (!text || text.length > max) invalid(`${label} inválido.`);
  return text;
}

export function reservationId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value) || /^__.*__$/.test(value)) invalid("Reserva inválida.");
  return value;
}

export function keyValue(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)
    || Buffer.from(value, "base64url").toString("base64url") !== value) invalid("Chave inválida.");
  return value;
}

export function enabledValue(value) {
  if (typeof value !== "boolean") invalid("Informe se a operação deve ativar ou remover o item.");
  return value;
}

export function quoteVersionValue(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) invalid("Consulte o preço e a duração antes de confirmar.");
  return value;
}
