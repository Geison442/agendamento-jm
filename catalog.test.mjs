import assert from "node:assert/strict";
import { test } from "node:test";
import { initialServices, quoteServices, serviceIds, validateService } from "./backend/catalog.mjs";

test("catálogo oficial tem 15 IDs únicos e mantém os três IDs legados equivalentes", () => {
  assert.equal(initialServices.length, 15);
  assert.equal(new Set(initialServices.map(item => item.id)).size, 15);
  for (const [id, price, duration] of [["corte-social", 2500, 30], ["sobrancelha", 500, 10], ["pezinho", 500, 10], ["platinado", 12000, 180]]) {
    const item = initialServices.find(item => item.id === id);
    assert.deepEqual([item.priceCents, item.durationMinutes, item.active], [price, duration, true]);
  }
});

test("cotação soma valores em centavos e invalida mudanças de preço ou tempo", () => {
  const items = [initialServices.find(item => item.id === "corte-social"), initialServices.find(item => item.id === "platinado")];
  const quote = quoteServices(items);
  assert.equal(quote.totalPriceCents, 14500);
  assert.equal(quote.totalDurationMinutes, 210);
  for (const changes of [{ priceCents: 3000 }, { durationMinutes: 60 }, { active: false }]) {
    assert.throws(() => quoteServices([{ ...items[0], ...changes }, items[1]], quote.quoteVersion),
      { code: "failed-precondition", details: "catalog-changed" });
  }
});

test("cadastro aceita categoria nova e valida centavos, duração e status", () => {
  const item = { name: " Serviço novo ", description: "", category: "Categoria nova", priceCents: 1299,
    durationMinutes: 12, active: false, displayOrder: 0 };
  assert.deepEqual(validateService(item), { ...item, name: "Serviço novo" });
  for (const changes of [{ priceCents: 12.99 }, { durationMinutes: 0 }, { active: "true" }, { id: "a", createdAt: 5 }]) {
    assert.throws(() => validateService({ ...item, ...changes }), { code: "invalid-argument" });
  }
});

test("a combinação ordena os IDs e recusa duplicação do mesmo serviço", () => {
  assert.deepEqual(serviceIds(["pezinho", "corte-social"]), ["corte-social", "pezinho"]);
  assert.throws(() => serviceIds(["pezinho", "pezinho"]), { code: "invalid-argument" });
});
