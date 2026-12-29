import { agenda, businessNow, toMinutes, toTime } from "../agenda.mjs";
import { adminDateLabel } from "./admin-calendar.mjs";
import { $, element, money } from "./ui.mjs";

const icons = {
  calendar: "M3 8h18m-14-5v4m10-4v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 7h2m3 0h2m3 0h1m-11 4h2m3 0h2",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-16v6l4 2",
  scissors: "m9 9 12 12M9 15l12-12M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  coins: "M19 6c0 2-3.1 3-7 3S5 8 5 6s3.1-3 7-3 7 1 7 3ZM5 6v12c0 2 3.1 3 7 3s7-1 7-3V6M5 12c0 2 3.1 3 7 3s7-1 7-3",
  bolt: "m13 2-9 12h7l-1 8 10-12h-7l1-8Z",
  blocked: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM5 5l14 14",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 5 0 0 1 14 0",
  leave: "M3 16a9 9 0 0 1 18 0H3Zm9-9V4m0 12v5m-4 0h8"
};
const xml = "http://www.w3.org/2000/svg";
const previewLimit = 5;
const servicesLimit = 3;
const normalize = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim();

function icon(name) {
  const svg = document.createElementNS(xml, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(xml, "path");
  line.setAttribute("d", icons[name]);
  svg.append(line);
  return svg;
}

export function getOverviewData({ date, reservations }, services, now) {
  const active = reservations.filter(item => item.status !== "cancelled");
  const upcoming = date < now.date ? [] : active.filter(item =>
    date > now.date || toMinutes(item.horario) > now.minutes).sort((a, b) => a.horario.localeCompare(b.horario));
  const prices = active.map(item => typeof item.total === "number" ? Math.round(item.total * 100) : NaN);
  const scheduledCents = prices.every(Number.isSafeInteger) ? prices.reduce((sum, value) => sum + value, 0) : null;
  return {
    reservationCount: active.length,
    upcoming,
    activeServices: services.filter(item => item.active === true),
    scheduledCents
  };
}

function serviceNames(item) {
  return Array.isArray(item.servicos) ? item.servicos.map(service => service.nome).join(", ") : item.servicos;
}

function button(label, callback, className, image) {
  const node = element("button", className);
  node.type = "button";
  if (image) node.append(icon(image));
  node.append(document.createTextNode(label));
  node.onclick = () => callback(node);
  return node;
}

function title(label, image, tag = "h2") {
  const heading = element(tag, "ad-overview-title");
  heading.append(icon(image), element("span", "", label));
  return heading;
}

function panel(className, heading, image, action) {
  const section = element("section", `ad-surface ad-overview-card ${className}`);
  const header = element("div", "ad-overview-card-head");
  header.append(title(heading, image));
  if (action) header.append(action);
  section.append(header);
  return section;
}

function metric(label, value, image, detail, id) {
  const card = element("div", "ad-surface ad-metric");
  const output = element("strong", "ad-metric-value", value);
  output.id = id;
  card.append(title(label, image, "h2"), output, element("p", "ad-muted", detail));
  return card;
}

function table(headers) {
  const wrapper = element("table", "ad-overview-table");
  const head = wrapper.createTHead().insertRow();
  for (const label of headers) {
    const cell = element("th", "", label);
    cell.scope = "col";
    head.append(cell);
  }
  return { wrapper, body: wrapper.createTBody() };
}

export function installAdminOverview({ navigate, cancel, showBooking }) {
  const root = $("abaVisao");
  const search = $("adminBuscaVisao");
  let draws;

  function clear() {
    draws = undefined;
    root.replaceChildren();
  }

  function reset() {
    clear();
    search.value = "";
  }

  search.oninput = () => draws?.(normalize(search.value));

  function render({ day, services }) {
    const totals = getOverviewData(day, services, businessNow());
    const dateLabel = adminDateLabel(day.date);
    const link = (label, tab) => button(label, () => navigate(tab), "ad-button ad-overview-link");
    const metrics = element("div", "ad-metrics");
    metrics.append(
      metric("Agendamentos hoje", totals.reservationCount, "calendar", "Reservas ativas no dia", "adminHojeTotal"),
      metric("Próximos inícios", totals.upcoming.length, "clock", "Reservas ainda por começar", "adminHojeProximos"),
      metric("Serviços ativos", totals.activeServices.length, "scissors", "Disponíveis para agendamento", "adminHojeServicos"),
      metric("Valor agendado hoje", totals.scheduledCents === null ? "—" : money(totals.scheduledCents), "coins",
        totals.scheduledCents === null ? "Há valores sem registro válido" : "Soma das reservas ativas", "adminHojeValor")
    );

    const middle = element("div", "ad-overview-middle");
    const bookings = panel("ad-overview-bookings", "Próximos agendamentos", "calendar", link("Ver agenda completa", "agendamentos"));
    const bookingsTable = table(["Cliente", "Serviço", "Horário", "Status", "Ação"]);
    bookingsTable.wrapper.setAttribute("aria-label", "Próximos agendamentos do dia");
    const bookingsEmpty = element("p", "ad-overview-empty");
    bookings.append(bookingsTable.wrapper, bookingsEmpty);

    const shortcuts = panel("ad-quick-actions", "Ações rápidas", "bolt");
    const actions = element("div", "ad-quick-list");
    for (const [label, tab, focus, image] of [
      ["Novo bloqueio", "bloqueios", "adminDataBloqueio", "blocked"],
      ["Adicionar serviço", "servicos", "btnNovoServico", "scissors"],
      ["Registrar folga", "folgas", "folgaData", "leave"]
    ]) {
      actions.append(button(label, () => navigate(tab, focus), "ad-button ad-secondary", image));
    }
    shortcuts.append(actions);
    middle.append(bookings, shortcuts);

    const bottom = element("div", "ad-overview-bottom");
    const blocks = panel("ad-overview-blocks", "Horários bloqueados", "blocked", link("Gerenciar bloqueios", "bloqueios"));
    const restrictions = [...day.blocks].sort((a, b) => a.horario.localeCompare(b.horario)).map(block => {
      const end = toMinutes(block.horario) + agenda.blockMinutes;
      return [Number.isFinite(end) && end <= 1440 ? `${block.horario} – ${toTime(end)}` : block.horario, "Bloqueio manual"];
    });
    restrictions.push(...day.daysOff.map(item => ["Dia inteiro", item.motivo || "Folga"]));
    if (restrictions.length) {
      const list = element("ul", "ad-overview-restrictions");
      list.append(...restrictions.map(([period, reason]) => {
        const row = element("li");
        row.append(icon("calendar"), element("span", "", period), element("span", "ad-muted", reason));
        return row;
      }));
      blocks.append(list);
    } else {
      blocks.append(element("p", "ad-overview-empty", "Nenhum bloqueio ou folga para hoje."));
    }

    const catalog = panel("ad-overview-services", "Serviços", "scissors", link("Gerenciar serviços", "servicos"));
    const serviceTable = table(["Serviço", "Valor", "Duração"]);
    serviceTable.wrapper.setAttribute("aria-label", "Prévia dos serviços ativos");
    const servicesEmpty = element("p", "ad-overview-empty");
    catalog.append(serviceTable.wrapper, servicesEmpty);
    bottom.append(blocks, catalog);

    function drawLists(term) {
      const matchingBookings = totals.upcoming.filter(item =>
        normalize(`${item.cliente ?? ""} ${serviceNames(item) ?? ""} ${item.horario}`).includes(term)).slice(0, previewLimit);
      bookingsTable.body.replaceChildren(...matchingBookings.map(item => {
        const row = element("tr");
        const name = element("td", "ad-overview-client");
        const customer = item.cliente || "Cliente sem nome registrado";
        const details = button(customer, () => showBooking(day.date, item.id), "ad-button ad-overview-details", "user");
        details.setAttribute("aria-label", `Ver reserva de ${customer}, às ${item.horario}`);
        name.append(details);
        const state = element("td");
        state.append(element("span", "ad-overview-state", item.status === "confirmed" ? "Confirmado" : "Ativo"));
        const action = element("td", "ad-overview-action");
        const cancelButton = button("Cancelar", trigger => cancel(trigger, day.date, item), "ad-button ad-overview-link");
        cancelButton.setAttribute("aria-label", `Cancelar reserva de ${item.cliente || "cliente sem nome registrado"}, às ${item.horario}`);
        action.append(cancelButton);
        row.append(name, element("td", "ad-overview-description", serviceNames(item) || "Serviços sem descrição"),
          element("td", "ad-overview-time", item.endTime ? `${item.horario} – ${item.endTime}` : item.horario), state, action);
        return row;
      }));
      bookingsTable.wrapper.hidden = matchingBookings.length === 0;
      bookingsEmpty.hidden = matchingBookings.length > 0;
      bookingsEmpty.textContent = term ? "Nenhum agendamento corresponde à busca." : "Não há próximos agendamentos hoje.";

      const matchingServices = totals.activeServices.filter(item => normalize(item.name).includes(term)).slice(0, servicesLimit);
      serviceTable.body.replaceChildren(...matchingServices.map(item => {
        const row = element("tr");
        row.append(element("td", "", item.name), element("td", "", money(item.priceCents)),
          element("td", "ad-overview-time", `${item.durationMinutes} min`));
        return row;
      }));
      serviceTable.wrapper.hidden = matchingServices.length === 0;
      servicesEmpty.hidden = matchingServices.length > 0;
      servicesEmpty.textContent = term ? "Nenhum serviço corresponde à busca." : "Nenhum serviço ativo no catálogo.";
    }

    draws = drawLists;
    drawLists(normalize(search.value));
    root.replaceChildren(element("p", "ad-overview-date ad-muted", dateLabel), metrics, middle, bottom);
  }

  return { clear, reset, render };
}
