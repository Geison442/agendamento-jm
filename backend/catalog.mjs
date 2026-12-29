import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { AgendaError, enabledValue, fields, reservationId, textValue } from "./contracts.mjs";

// Names and prices were provided by the shop. Categories and durations are provisional.
export const initialServices = [
  ["corte-maquina-geral", "Corte máquina geral", "Cortes", 2000, 20],
  ["corte-social", "Corte social", "Cortes", 2500, 30],
  ["corte-somente-tesoura", "Corte somente tesoura", "Cortes", 3000, 40],
  ["corte-degrade", "Corte degradê", "Cortes", 3000, 40],
  ["corte-navalhado", "Corte navalhado", "Cortes", 3500, 45],
  ["cavanhaque", "Cavanhaque", "Barba", 1000, 15],
  ["barba-raspada-maquina", "Barba raspada na máquina", "Barba", 1000, 15],
  ["barba-raspada-gilete", "Barba raspada na gilete", "Barba", 1500, 20],
  ["barba-desenhada", "Barba desenhada", "Barba", 2000, 30],
  ["platinado", "Platinado", "Química e coloração", 12000, 180],
  ["reflexo", "Reflexo", "Química e coloração", 10000, 120],
  ["luzes", "Luzes", "Química e coloração", 10000, 120],
  ["pigmentacao", "Pigmentação", "Química e coloração", 5000, 40],
  ["sobrancelha", "Sobrancelha", "Acabamentos", 500, 10],
  ["pezinho", "Pezinho", "Acabamentos", 500, 10]
].map(([id, name, category, priceCents, durationMinutes], index) => ({
  id, name, category, priceCents, durationMinutes, description: "", active: true, displayOrder: (index + 1) * 10
}));

export async function seedInitialCatalog(db) {
  const collection = db.collection("servicos");
  const refs = initialServices.map(item => collection.doc(item.id));
  await db.runTransaction(async transaction => {
    const existing = await transaction.getAll(...refs);
    existing.forEach((doc, index) => {
      if (!doc.exists) {
        const timestamp = FieldValue.serverTimestamp();
        transaction.create(refs[index], { ...initialServices[index], createdAt: timestamp, updatedAt: timestamp });
      }
    });
  });
}

export function serviceIds(value) {
  if (!Array.isArray(value) || !value.length || value.length > 30 || new Set(value).size !== value.length) {
    throw new AgendaError("invalid-argument", "Selecione serviços válidos, sem repetições.");
  }
  return value.map(reservationId).sort();
}

function catalogChanged() {
  return new AgendaError("failed-precondition", "O catálogo mudou. Revise os serviços, o preço e a duração antes de confirmar.", "catalog-changed");
}

export function quoteServices(items, expectedVersion) {
  if (items.some(item => !item?.active)) throw catalogChanged();
  const services = items.map(({ id, name, priceCents, durationMinutes }) => ({
    id, nome: name, preco: priceCents / 100, priceCents, durationMinutes
  }));
  const quoteVersion = createHash("sha256").update(JSON.stringify(services)).digest("hex");
  if (expectedVersion !== undefined && quoteVersion !== expectedVersion) throw catalogChanged();
  return {
    services, quoteVersion,
    totalPriceCents: services.reduce((sum, item) => sum + item.priceCents, 0),
    totalDurationMinutes: services.reduce((sum, item) => sum + item.durationMinutes, 0)
  };
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new AgendaError("invalid-argument", `${label} deve ser um inteiro entre ${min} e ${max}.`);
  }
  return value;
}

export function validateService(input) {
  fields(input, ["id", "name", "description", "category", "priceCents", "durationMinutes", "active", "displayOrder"]);
  return {
    name: textValue(input.name, 100, "Nome"),
    description: input.description === "" ? "" : textValue(input.description, 500, "Descrição"),
    category: textValue(input.category, 80, "Categoria"),
    priceCents: integer(input.priceCents, 0, 10000000, "Preço em centavos"),
    durationMinutes: integer(input.durationMinutes, 1, 780, "Duração em minutos"),
    active: enabledValue(input.active),
    displayOrder: integer(input.displayOrder, 0, 1000000, "Ordem")
  };
}

function publicService({ id, name, description, category, priceCents, durationMinutes, displayOrder }) {
  return { id, name, description, category, priceCents, durationMinutes, displayOrder };
}

export function createCatalog(db) {
  const collection = db.collection("servicos");
  async function list(input, admin = false) {
    fields(input, admin ? ["category"] : []);
    const category = input.category === undefined ? null : textValue(input.category, 80, "Categoria");
    const query = admin ? collection : collection.where("active", "==", true);
    const snapshot = await query.get();
    const items = snapshot.docs.map(doc => doc.data());
    const categories = [...new Set(items.map(item => item.category))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const services = items.filter(item => !category || item.category === category)
      .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id))
      .map(item => admin ? { ...publicService(item), active: item.active,
        createdAt: item.createdAt?.toDate().toISOString(), updatedAt: item.updatedAt?.toDate().toISOString() } : publicService(item));
    return { services, categories };
  }

  async function save(input) {
    const data = validateService(input);
    const ref = input.id === undefined ? collection.doc() : collection.doc(reservationId(input.id));
    const timestamp = FieldValue.serverTimestamp();
    if (input.id === undefined) {
      await ref.create({ ...data, id: ref.id, createdAt: timestamp, updatedAt: timestamp });
    } else {
      await db.runTransaction(async transaction => {
        if (!(await transaction.get(ref)).exists) throw new AgendaError("not-found", "Serviço não encontrado.");
        transaction.update(ref, { ...data, updatedAt: timestamp });
      });
    }
    return { id: ref.id };
  }

  async function quote(transaction, ids, version) {
    const docs = await transaction.getAll(...ids.map(id => collection.doc(id)));
    return quoteServices(docs.map(doc => doc.data()), version);
  }
  return { list, save, quote };
}
