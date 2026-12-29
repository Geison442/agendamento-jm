import {
  agenda, availableSlots, blockInterval, businessNow, generateSlots, overlaps,
  reservationInterval, toMinutes, toTime, weekday
} from "../agenda.mjs";
import { $, element, errorCode, errorText, money, temporary } from "./ui.mjs";
import { adminDateLabel, installAdminCalendar } from "./admin-calendar.mjs";
import { installAdminCatalog } from "./admin-catalog.mjs";
import { installAdminOverview } from "./admin-overview.mjs";

const sections = {
  visao: ["abaVisao", ""],
  agendamentos: ["adminListaAgendamentos", "Veja os atendimentos e a disponibilidade do dia."],
  servicos: ["listaServicosAdmin", "Organize o catálogo que aparece no agendamento."],
  bloqueios: ["adminBloqueioGrid", "Reserve faixas da agenda para compromissos internos."],
  folgas: ["folgaLista", "Consulte e cadastre dias inteiros sem atendimento."]
};

const reserveInterval = item => item.endTime && reservationInterval({ ...item, endMinutes: toMinutes(item.endTime) });

export function installAdmin(callApi, session) {
  const login = $("modalAdminLogin");
  const panel = $("adminPanel");
  const loginError = $("adminLoginErr");
  const publicBooking = $("publicBooking");
  const confirmDialog = $("adminConfirmacao");
  const tabs = [...panel.querySelectorAll("[data-aba]")];
  let authorized = false;
  let publicCatalogChanged = false;
  let generation = 0;
  let queryVersion = 0;
  let activeTab = "visao";
  let loginPending = false;
  let writing = false;
  let overviewDate;
  const catalog = installAdminCatalog(mutate);
  const calendar = installAdminCalendar(refresh);
  const overview = installAdminOverview({ navigate, cancel: cancelBooking, showBooking });

  function status(message = "", tone = "error", retry = false) {
    const node = $("adminStatus");
    node.textContent = message;
    node.dataset.tone = tone;
    $("adminFeedback").hidden = !message;
    $("btnAdminRetry").hidden = !retry;
  }

  function openLogin(message = "") {
    loginError.textContent = message;
    loginError.hidden = !message;
    if (!login.open) login.showModal();
    $("adminEmail").focus();
  }

  function selectTab(tab, focus) {
    activeTab = tab.dataset.aba;
    panel.dataset.activeTab = activeTab;
    $("adminTitle").textContent = tab.dataset.title;
    $("adminSubtitle").textContent = sections[activeTab][1];
    $("adminSubtitle").hidden = !sections[activeTab][1];
    $("adminBuscaVisaoWrap").hidden = activeTab !== "visao";
    $("btnNovoServico").hidden = activeTab !== "servicos";
    for (const other of tabs) {
      if (tab === other) other.setAttribute("aria-current", "page");
      else other.removeAttribute("aria-current");
      $(other.getAttribute("aria-controls")).hidden = tab !== other;
    }
    if (focus) {
      $("adminTitle").focus({ preventScroll: true });
      scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function clearDay() {
    for (const id of ["adminContador", "adminDiaRestricao", "adminFaixas", "adminHoraBloqueioTitle"]) $(id).hidden = true;
    for (const id of ["adminContador", "adminDiaRestricao", "adminHorariosLivres", "adminHoraBloqueioResumo"]) $(id).replaceChildren();
  }

  function hidePanel() {
    authorized = false;
    generation++;
    if (confirmDialog.open) confirmDialog.close("back");
    $("adminConfirmText").textContent = "";
    catalog.reset();
    overview.reset();
    overviewDate = undefined;
    panel.hidden = true;
    publicBooking.hidden = false;
    clearDay();
    for (const [target] of Object.values(sections)) {
      $(target).replaceChildren();
      $(target).removeAttribute("aria-busy");
    }
    for (const id of ["adminSessao", "adminMesDias", "adminDiaSelecionado", "adminBloqueioInfo"]) $(id).replaceChildren();
    $("adminBloqueioInfo").hidden = true;
    $("formFolga").reset();
    status();
    if (publicCatalogChanged) {
      publicCatalogChanged = false;
      document.dispatchEvent(new Event("catalog:changed"));
    }
  }

  function showApiError(error, fallback, { serviceForm = false, retry = false } = {}) {
    const code = errorCode(error);
    if (code === "unauthenticated" || code === "permission-denied") {
      hidePanel();
      openLogin(code === "permission-denied" ? "Esta conta não está autorizada a acessar o painel." : "Sua sessão expirou. Entre novamente.");
      void session.logout().catch(() => {});
    } else if (serviceForm) {
      catalog.showError(errorText(error, fallback));
    } else {
      status(errorText(error, fallback), "error", retry);
    }
  }

  async function authorize(user) {
    hidePanel();
    if (!user) return;
    const current = generation;
    const date = businessNow().date;
    try {
      const data = await callApi("consultarAgenda", { date });
      if (generation !== current) return;
      calendar.select(date, false, false);
      $("adminDataBloqueio").value = $("folgaData").value = date;
      $("adminSessao").textContent = user.email ?? "Barbeiro";
      if (login.open) login.close();
      publicBooking.hidden = true;
      panel.hidden = false;
      authorized = true;
      selectTab(tabs.find(item => item.dataset.aba === "visao"), true);
      void reload(data);
    } catch (error) {
      if (generation !== current) return;
      openLogin(errorCode(error) === "permission-denied" ? "Esta conta não está autorizada a acessar o painel."
        : temporary(error) ? "Não foi possível verificar a sessão agora. Entre novamente para tentar."
          : "Não foi possível autorizar a sessão. Entre novamente.");
      await session.logout().catch(() => {});
    }
  }

  session.watch(authorize);
  $("btnAdminGear").onclick = () => { $("adminSenha").value = ""; openLogin(); };
  $("btnFecharLogin").onclick = () => { if (!loginPending) login.close(); };
  login.addEventListener("cancel", event => { if (loginPending) event.preventDefault(); });
  login.addEventListener("close", () => {
    $("adminSenha").value = "";
    if (!authorized && !publicBooking.hidden) $("btnAdminGear").focus();
  });
  $("formAdminLogin").onsubmit = async event => {
    event.preventDefault();
    if (loginPending) return;
    const button = $("btnAdminEntrar");
    loginPending = button.disabled = $("btnFecharLogin").disabled = true;
    button.textContent = "Entrando…";
    loginError.hidden = true;
    try {
      await session.login($("adminEmail").value.trim(), $("adminSenha").value);
      $("adminSenha").value = "";
    } catch (error) {
      openLogin(temporary(error) ? "Conexão temporariamente indisponível. Tente novamente." : "Não foi possível entrar com este e-mail e senha.");
    } finally {
      loginPending = button.disabled = $("btnFecharLogin").disabled = false;
      button.textContent = "Entrar no painel";
    }
  };
  $("btnAdminSair").onclick = async () => {
    try {
      await session.logout();
      if (!publicBooking.hidden) $("btnAdminGear").focus();
    } catch {
      status("Não foi possível sair. Tente novamente.");
    }
  };

  async function mutate(button, endpoint, data, fallback, success, { serviceForm = false } = {}) {
    if (!authorized || writing) return;
    const current = generation;
    writing = button.disabled = true;
    status();
    try {
      await callApi(endpoint, data);
      if (endpoint === "salvarServico") {
        if (authorized) publicCatalogChanged = true;
        else document.dispatchEvent(new Event("catalog:changed"));
      } else {
        document.dispatchEvent(new Event("agenda:changed"));
      }
      if (generation !== current) return;
      if (await reload()) status(success, "success");
      return generation === current;
    } catch (error) {
      if (generation === current) showApiError(error, fallback, { serviceForm });
    } finally {
      writing = button.disabled = false;
    }
  }

  function ask(trigger, { title, description, action }, apply) {
    if (!authorized || writing || confirmDialog.open) return;
    $("adminConfirmTitle").textContent = title;
    $("adminConfirmText").textContent = description;
    $("adminConfirmAction").textContent = action;
    confirmDialog.returnValue = "back";
    confirmDialog.addEventListener("close", async () => {
      $("adminConfirmText").textContent = "";
      if (confirmDialog.returnValue !== "confirm" || !authorized) return;
      await apply();
      if (authorized && (!trigger.isConnected || document.activeElement === document.body)
        && (document.activeElement === document.body || document.activeElement === trigger)) $("adminTitle").focus();
    }, { once: true });
    confirmDialog.showModal();
  }

  function cancelBooking(button, date, item) {
    ask(button, { title: "Cancelar atendimento?", action: "Cancelar atendimento",
      description: `A reserva de ${item.cliente || "cliente sem nome registrado"}, às ${item.horario}, será cancelada. As demais restrições do dia continuam válidas.`
    }, () => mutate(button, "cancelarComoBarbeiro", { date, id: item.id }, "Não foi possível cancelar a reserva.", "Atendimento cancelado."));
  }

  function renderReservations({ date, reservations, blocks, daysOff }) {
    const active = reservations.filter(item => item.status !== "cancelled");
    const count = $("adminContador");
    count.hidden = !active.length;
    const total = active.reduce((sum, item) => sum + Math.round((Number(item.total) || 0) * 100), 0);
    const countLabel = active.length === 1 ? "1 atendimento confirmado" : `${active.length} atendimentos confirmados`;
    count.textContent = `${countLabel} · Valor agendado: ${money(total)}`;
    const dayOff = daysOff.length > 0;
    const regularDay = agenda.appointmentDays.includes(weekday(date));
    const restriction = $("adminDiaRestricao");
    restriction.textContent = dayOff ? `Folga · ${daysOff.map(item => item.motivo || "Sem motivo registrado").join(", ")}`
      : weekday(date) === agenda.walkInDay ? "Atendimento por ordem de chegada." : "Dia sem atendimento.";
    restriction.hidden = regularDay && !dayOff;

    const rows = active.map(item => {
      const row = element("li", "ad-booking-row");
      row.dataset.bookingId = item.id;
      row.tabIndex = -1;
      const time = element("div", "ad-time");
      time.append(element("strong", "", item.horario));
      if (item.endTime) time.append(element("span", "ad-muted", `até ${item.endTime}`));
      const details = element("div", "ad-booking-detail");
      const duration = toMinutes(item.endTime) - toMinutes(item.horario);
      const services = Array.isArray(item.servicos) ? item.servicos.map(service => service.nome).join(", ") : item.servicos;
      details.append(element("strong", "", item.cliente || "Cliente sem nome registrado"),
        element("p", "ad-muted", services || "Serviços sem descrição"), element("p", "ad-muted", item.endTime ? `${duration} min` : "Duração não registrada"));
      const actions = element("div", "ad-booking-actions");
      const button = element("button", "ad-button ad-secondary", "Cancelar");
      button.type = "button";
      button.onclick = () => cancelBooking(button, date, item);
      actions.append(element("strong", "", money(item.total * 100)), button);
      row.append(time, details, actions);
      return row;
    });
    $("adminListaAgendamentos").replaceChildren(...(rows.length ? rows : [element("li", "ad-empty", "Nenhum agendamento confirmado neste dia.")]));

    const starts = availableSlots(date, agenda.slotMinutes, {
      reservations: active.map(reserveInterval).filter(Boolean), blocks, dayOff
    }, businessNow());
    $("adminFaixas").hidden = (!regularDay || dayOff) && !blocks.length;
    $("adminFaixasTitle").hidden = $("adminFaixasHint").hidden = !regularDay || dayOff;
    $("adminFaixasHint").textContent = starts.length ? `Faixas de ${agenda.slotMinutes} min sem sobreposição com reservas ou bloqueios.` : "Nenhum início livre na grade para esta duração.";
    $("adminHorariosLivres").replaceChildren(...starts.map(start => element("li", "", toTime(start))));
    $("adminHoraBloqueioTitle").hidden = !blocks.length;
    $("adminHoraBloqueioResumo").replaceChildren(...blocks.map(block => block.horario).sort().map(time => element("li", "", time)));
  }

  function renderBlocks(data) {
    const active = data.reservations.map(reserveInterval).filter(Boolean);
    const existing = new Set(data.blocks.map(block => block.horario));
    const info = $("adminBloqueioInfo");
    info.textContent = data.daysOff.length
      ? `Folga · ${data.daysOff.map(item => item.motivo || "Sem motivo registrado").join(", ")}`
      : `Cada bloqueio dura ${agenda.blockMinutes} min. Selecione uma faixa livre para bloquear ou uma faixa bloqueada para remover.`;
    info.hidden = false;

    const slots = generateSlots(agenda.blockMinutes).map(toTime);
    const buttons = [...new Set([...slots, ...existing])].sort().map(startTime => {
      const enabled = existing.has(startTime);
      const booked = !enabled && active.some(interval => overlaps(interval, blockInterval({ horario: startTime })));
      const button = element("button", "ad-button ad-secondary ad-slot");
      button.type = "button";
      button.dataset.blocked = String(enabled);
      button.disabled = booked || !slots.includes(startTime) || (!enabled && data.daysOff.length > 0);
      const label = enabled ? "Remover bloqueio" : booked ? "Com atendimento" : "Bloquear";
      button.append(element("strong", "ad-time", startTime), element("span", "", label));
      if (!slots.includes(startTime)) button.append(element("span", "", "Fora da grade atual"));
      const apply = () => mutate(button, "definirBloqueio", { date: data.date, startTime, enabled: !enabled },
        "Não foi possível atualizar o bloqueio.", enabled ? "Bloqueio removido." : "Horário bloqueado.");
      button.onclick = () => {
        if (!enabled) return void apply();
        ask(button, { title: "Remover bloqueio?", action: "Remover bloqueio",
          description: `A faixa das ${startTime} ficará sem este bloqueio.` }, apply);
      };
      return button;
    });
    $("adminBloqueioGrid").replaceChildren(...buttons);
  }

  function renderDaysOff({ daysOff }) {
    const rows = daysOff.map(({ date, motivo }) => {
      const row = element("li", "ad-leave-row");
      const details = element("div");
      details.append(element("strong", "", adminDateLabel(date)), element("p", "ad-muted", motivo || "Sem motivo registrado"));
      const button = element("button", "ad-button ad-secondary", "Remover");
      button.type = "button";
      button.onclick = () => ask(button, { title: "Remover folga?", action: "Remover folga",
        description: `O dia ${adminDateLabel(date)} seguirá as regras habituais da agenda.`
      }, () => mutate(button, "definirFolga", { date, enabled: false }, "Não foi possível remover a folga.", "Folga removida."));
      row.append(details, button);
      return row;
    });
    $("folgaLista").replaceChildren(...(rows.length ? rows : [element("li", "ad-empty", "Nenhuma folga cadastrada.")]));
  }

  async function loadOverview(initialDay) {
    const date = businessNow().date;
    const [day, { services }] = await Promise.all([
      initialDay?.date === date ? initialDay : callApi("consultarAgenda", { date }),
      callApi("listarServicosAdmin", {})
    ]);
    return { day, services };
  }

  function renderOverview(data) {
    overviewDate = data.day.date;
    overview.render(data);
  }

  async function reload(initialDay) {
    if (!authorized) return false;
    const current = generation;
    const request = ++queryVersion;
    const target = $(sections[activeTab][0]);
    const isCurrent = () => generation === current && queryVersion === request;
    if (activeTab === "visao") overview.clear();
    else target.replaceChildren();
    target.setAttribute("aria-busy", "true");
    if (activeTab === "servicos") catalog.clear();
    if (activeTab === "agendamentos") clearDay();
    if (activeTab === "bloqueios") $("adminBloqueioInfo").hidden = true;
    status("Carregando…", "loading");
    const [load, render] = {
      visao: [() => loadOverview(initialDay), renderOverview],
      servicos: [() => callApi("listarServicosAdmin", {}), catalog.render],
      agendamentos: [() => callApi("consultarAgenda", { date: $("adminDataFiltro").value }), renderReservations],
      bloqueios: [() => callApi("consultarAgenda", { date: $("adminDataBloqueio").value }), renderBlocks],
      folgas: [() => callApi("consultarAgenda", { listDaysOff: true }), renderDaysOff]
    }[activeTab];
    try {
      const data = await load();
      if (!isCurrent()) return false;
      render(data);
      status();
      return true;
    } catch (error) {
      if (isCurrent()) showApiError(error, "Não foi possível carregar os dados desta seção.", { retry: true });
      return false;
    } finally {
      if (target.getAttribute("aria-busy") === "true" && (isCurrent() || target.id !== sections[activeTab][0])) {
        target.removeAttribute("aria-busy");
      }
    }
  }

  function refresh() { void reload(); }
  function navigate(name, focus) {
    selectTab(tabs.find(tab => tab.dataset.aba === name), true);
    refresh();
    if (focus === "btnNovoServico") $(focus).click();
    else if (focus) $(focus).focus();
  }

  async function showBooking(date, id) {
    selectTab(tabs.find(tab => tab.dataset.aba === "agendamentos"), true);
    calendar.select(date, false, false);
    if (!await reload()) return;
    [...$("adminListaAgendamentos").children].find(row => row.dataset.bookingId === id)?.focus();
  }

  for (const tab of tabs) tab.onclick = () => navigate(tab.dataset.aba);
  const updateOverviewDate = () => {
    if (!document.hidden && authorized && activeTab === "visao" && overviewDate && overviewDate !== businessNow().date) refresh();
  };
  document.addEventListener("visibilitychange", updateOverviewDate);
  window.addEventListener("focus", updateOverviewDate);
  $("btnAdminRetry").onclick = refresh;
  $("adminDataBloqueio").onchange = () => {
    if (!$("adminDataBloqueio").value) $("adminDataBloqueio").value = businessNow().date;
    refresh();
  };
  $("formFolga").onsubmit = async event => {
    event.preventDefault();
    const date = $("folgaData").value;
    const reason = $("folgaMotivo").value.trim();
    if (await mutate($("btnAdicionarFolga"), "definirFolga", { date, enabled: true, ...(reason && { reason }) },
      "Não foi possível cadastrar a folga.", "Folga cadastrada.")) $("folgaMotivo").value = "";
  };
}
