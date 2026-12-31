import { test, expect } from "@playwright/test";
import { addDays, businessNow, weekday } from "../agenda.mjs";

const local = "/?emulator=1";
const next = dayOfWeek => Array.from({ length: 7 }, (_, i) => addDays(businessNow().date, i + 1)).find(date => weekday(date) === dayOfWeek);
const nextBookable = () => Array.from({ length: 7 }, (_, i) => addDays(businessNow().date, i + 1)).find(date => [2, 3, 5].includes(weekday(date)));

async function services(page) {
  await page.goto(local);
  await expect(page.locator("#catalogoServicos .jm-service")).toHaveCount(15);
}

async function selectTime(page, date, time = "10:00") {
  await page.locator('[data-service-id="corte-social"]').click();
  await page.locator("#btnStep2").click();
  await page.locator(`#dias [data-date="${date}"]`).click();
  await page.locator("#containerHoras").getByRole("button", { name: time, exact: true }).click();
  await page.locator("#btnAgendar").click();
  await page.locator("#nome").fill("Cliente sintético");
}

test("reserva pública, bloqueio de duplicidade e comprovante em outro navegador", async ({ page, browser }) => {
  const errors = [], outside = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("request", request => {
    const { hostname, port } = new URL(request.url());
    if (hostname !== "127.0.0.1" || !["4173", "8080", "9099"].includes(port)) outside.push(hostname);
  });
  await services(page);
  await selectTime(page, nextBookable());
  await expect(page.locator("#step3")).toContainText("Jaelson (JM)");
  await expect(page.locator("#resumoTotal")).toContainText("25,00");
  await page.locator("#btnConfirmar").evaluate(button => { button.click(); button.click(); });
  await expect(page.locator("#sucessoTitle")).toBeVisible();
  await expect(page.locator("#telaSuccesso")).toContainText("Jaelson (JM)");
  await expect(page.locator("#sucessoHorario")).toHaveText("10:00–10:30");
  const proof = await page.locator("#comprovante").inputValue();
  expect(proof.length).toBe(119);
  expect(await page.locator("#abrirWhatsApp").getAttribute("href")).not.toContain(proof.split(".").at(-1));
  await page.locator("#navServicos").click();
  await expect(page.locator("#voltarComprovante")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#comprovante")).toHaveValue(proof);
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:4173" });
  try {
    const cancel = await other.newPage();
    await services(cancel);
    await cancel.locator("#linkCancelar").click();
    await cancel.locator("#cancelComprovante").fill(proof);
    await cancel.locator("#btnRevisarCancelamento").click();
    await cancel.locator("#btnConfirmarCancelamento").click();
    await expect(cancel.locator("#cancelMsg")).toHaveText("Agendamento cancelado.");
  } finally {
    await other.close();
  }
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test("barbeiro mantém agenda, edição, bloqueios, folgas e logout", async ({ page }) => {
  await services(page);
  await page.locator("#btnAdminGear").click();
  await page.locator("#adminEmail").fill("barbeiro@example.test");
  await page.locator("#adminSenha").fill("barbearia-local-2026");
  await page.locator("#btnAdminEntrar").click();
  await expect(page.locator("#adminHojeServicos")).toHaveText("15");
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(page.locator("#adminListaAgendamentos")).not.toHaveAttribute("aria-busy", "true");
  await page.getByRole("button", { name: "Serviços", exact: true }).click();
  const row = page.locator("#listaServicosAdmin li").filter({ hasText: "Corte social" });
  await row.getByRole("button", { name: "Editar" }).click();
  await expect(page.locator("#servicoPreco")).toHaveValue("25,00");
  await page.locator("#servicoDescricao").fill("Descrição sintética");
  await page.locator("#btnSalvarServico").click();
  await expect(row).toContainText("Descrição sintética");
  await page.getByRole("button", { name: "Bloqueios", exact: true }).click();
  await page.locator("#adminDataBloqueio").fill(next(3));
  await page.getByRole("button", { name: "15:00 Bloquear" }).click();
  await expect(page.getByRole("button", { name: "15:00 Remover bloqueio" })).toBeVisible();
  await page.getByRole("button", { name: "Folgas", exact: true }).click();
  await page.locator("#folgaData").fill(next(4));
  await page.locator("#folgaMotivo").fill("Folga sintética");
  await page.locator("#btnAdicionarFolga").click();
  await expect(page.locator("#folgaLista")).toContainText("Folga sintética");
  await page.locator("#btnAdminSair").click();
  await expect(page.locator("#adminPanel")).toBeHidden();
  await expect(page.locator("#folgaLista")).toBeEmpty();
});

test("calendário mostra folga no sábado sem expor motivo", async ({ page }) => {
  const saturday = next(6);
  await services(page);
  await page.locator("#btnAdminGear").click();
  await page.locator("#adminEmail").fill("barbeiro@example.test");
  await page.locator("#adminSenha").fill("barbearia-local-2026");
  await page.locator("#btnAdminEntrar").click();
  await page.getByRole("button", { name: "Folgas", exact: true }).click();
  await page.locator("#folgaData").fill(saturday);
  await page.locator("#folgaMotivo").fill("Motivo reservado");
  await page.locator("#btnAdicionarFolga").click();
  await expect(page.locator("#folgaLista")).toContainText("Motivo reservado");
  await page.locator("#btnAdminSair").click();
  await page.reload();
  const date = page.locator(`#dias [data-date="${saturday}"]`);
  await expect(date).toContainText("Fechado");
  await expect(date).toBeDisabled();
  await expect(page.locator("#publicBooking")).not.toContainText("Motivo reservado");
});

for (const width of [360, 390, 430, 768, 1024, 1440, 1672]) {
  test(`redesign público e navegação mantêm a ação acessível em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1672 ? 941 : 844 });
    await services(page);
    await page.locator("#jmHeroAgendar").press("Enter");
    await expect(page.locator("#servicosTitle")).toBeFocused();
    await page.locator('[data-service-id="corte-social"]').press("Space");
    await expect(page.locator("#btnStep2")).toBeEnabled();
    await page.locator("#btnStep2").click();
    await page.locator(`#dias [data-date="${nextBookable()}"]`).click();
    await expect(page.locator("#containerHoras").getByRole("button", { name: "10:00", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
