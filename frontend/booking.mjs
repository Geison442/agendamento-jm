import { addDays, agenda, businessNow, legacyDay, weekday } from "../agenda.mjs";
import { $, element, errorCode, errorText, latestRequest, money, temporary } from "./ui.mjs";

const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const days = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const pendingKey = "agenda.pendingConfirmation";
const whatsAppContact = "https://wa.me/5527998445517";
const slotLabels = new Map([
  ["occupied", "Reservado"],
  ["blocked", "Bloqueado"],
  ["duration", "Duração incompatível"],
  ["past", "Horário passado"]
]);

async function fingerprint(data) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function readPending() {
  try { return JSON.parse(sessionStorage.getItem(pendingKey)); } catch { return undefined; }
}

function storePending(value) {
  try {
    if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* Retry remains available in memory. */ }
}

function notice(id, text, tone = "") {
  const node = $(id);
  node.textContent = text;
  node.dataset.tone = tone;
  node.hidden = !text;
}

export function installBooking(callApi) {
  const selections = new Map();
  const summary = $("bookingSummary");
  const publicBooking = $("publicBooking");
  const sideTimes = $("sideTimes");
  const leaveReceiptDialog = $("sairComprovante");
  const panels = ["step1", "step2", "step3", "telaSuccesso"];
  const titles = ["servicosTitle", "horariosTitle", "revisaoTitle", "sucessoTitle"];
  let step = 1;
  let date;
  let startTime;
  let quote;
  let catalogLoading = true;
  let catalogRequest = 0;
  let confirming = false;
  let pending;
  let confirmedBooking;
  let leaveReceiptOpener;

  const serviceIds = () => [...selections.keys()].sort();
  const canReview = () => quote?.slots.includes(startTime);
  publicBooking.dataset.bookingStep = step;

  new ResizeObserver(() => {
    const height = Math.ceil(summary.getBoundingClientRect().height);
    if (height) document.documentElement.style.setProperty("--jm-summary-height", `${height}px`);
  }).observe(summary);

  publicBooking.addEventListener("focusin", ({ target }) => {
    if (summary.hidden || summary.contains(target) || target.closest("dialog")
      || getComputedStyle(summary).position !== "fixed") return;
    const gap = Number.parseFloat(getComputedStyle(publicBooking).getPropertyValue("--jm-space-2"));
    const overlap = target.getBoundingClientRect().bottom - summary.getBoundingClientRect().top + gap;
    if (overlap > 0) scrollBy({ top: Math.ceil(overlap), behavior: "instant" });
  });

  function updateSummary() {
    const chosen = [...selections.values()];
    const useQuote = step === 2 && quote;
    const price = useQuote ? quote.totalPriceCents : chosen.reduce((total, item) => total + item.priceCents, 0);
    const duration = useQuote ? quote.totalDurationMinutes : chosen.reduce((total, item) => total + item.durationMinutes, 0);
    $("totalValor").textContent = money(price);
    $("duracaoValor").textContent = `${duration} min`;
    $("summaryDate").textContent = date ? legacyDay(date) : "A escolher";
    $("summaryTime").textContent = startTime ?? "A escolher";
    $("selecaoHorarios").textContent = chosen.map(item => item.name).join(" · ");
    $("selecaoVazia").hidden = chosen.length > 0;
    $("servicosResumo").replaceChildren(...chosen.map(item => {
      const line = element("li");
      line.append(element("span", "", item.name), element("span", "", `${item.durationMinutes} min`));
      return line;
    }));
    $("btnStep2").disabled = catalogLoading || !chosen.length;
    $("btnAgendar").disabled = !canReview();
  }

  function showStep(next) {
    step = next;
    publicBooking.dataset.bookingStep = step;
    panels.forEach((id, index) => { $(id).hidden = index + 1 !== step; });
    for (let i = 1; i <= 3; i++) {
      const item = $(`prog${i}`);
      item.toggleAttribute("data-done", i < step);
      if (i === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
    $("bookingProgress").hidden = step === 4;
    summary.hidden = step >= 3;
    $("btnStep2").hidden = step !== 1;
    $("btnAgendar").hidden = $("editarSelecao").hidden = step !== 2;
    updateSummary();
    scrollTo({ top: 0, behavior: "instant" });
    $(titles[step - 1]).focus({ preventScroll: true });
  }

  function focusBooking(event) {
    event.preventDefault();
    if (confirming) return;
    const title = $(titles[step - 1]);
    title.focus({ preventScroll: true });
    title.scrollIntoView({ block: "start" });
  }

  const reloadBooking = () => location.reload();

  function guardReceiptExit(event) {
    if (step !== 4 || $("comprovantePainel").hidden) return false;
    event.preventDefault();
    leaveReceiptOpener = event.currentTarget;
    leaveReceiptDialog.showModal();
    $("voltarComprovante").focus();
    return true;
  }

  $("voltarComprovante").onclick = () => leaveReceiptDialog.close();
  $("seguirSemComprovante").onclick = () => {
    if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
    reloadBooking();
  };
  leaveReceiptDialog.addEventListener("close", () => {
    leaveReceiptOpener?.focus();
    leaveReceiptOpener = undefined;
  });

  function showSideTimes(message, loading = false) {
    sideTimes.replaceChildren();
    sideTimes.setAttribute("aria-busy", String(loading));
    const status = $("sideTimesStatus");
    status.textContent = message;
    status.hidden = !message;
  }

  function renderCatalog(items) {
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.category)) groups.set(item.category, []);
      groups.get(item.category).push(item);
    }
    const links = [];
    const sections = [...groups].map(([category, options], index) => {
      const section = element("section", "jm-category");
      section.id = `categoria-${index}`;
      const link = element("a", "jm-chip", category);
      link.href = `#${section.id}`;
      links.push(link);
      const list = element("ul", "jm-service-list");
      for (const item of options) {
        const row = element("li");
        const button = element("button", "jm-service");
        button.type = "button";
        button.dataset.serviceId = item.id;
        button.setAttribute("aria-pressed", String(selections.has(item.id)));
        const detail = element("span", "jm-service-detail");
        detail.append(element("span", "jm-service-name", item.name), element("span", "jm-small jm-muted", `${item.durationMinutes} min`));
        if (item.description) detail.append(element("span", "jm-small jm-muted jm-service-description", item.description));
        const check = element("span", "jm-service-check");
        check.setAttribute("aria-hidden", "true");
        button.append(detail, element("span", "jm-service-price", money(item.priceCents)), check);
        button.onclick = () => {
          if (selections.has(item.id)) selections.delete(item.id);
          else if (selections.size < 30) selections.set(item.id, item);
          else {
            notice("catalogoStatus", "Selecione até 30 serviços por reserva.", "warning");
            return;
          }
          button.setAttribute("aria-pressed", String(selections.has(item.id)));
          availability.invalidate();
          updateSummary();
        };
        row.append(button);
        list.append(row);
      }
      section.append(element("h2", "jm-category-title", category), list);
      return section;
    });
    $("catalogoServicos").replaceChildren(...sections);
    $("categoriasPublicas").replaceChildren(...links);
    $("categoriasPublicas").hidden = !links.length;
  }

  async function loadCatalog() {
    const request = ++catalogRequest;
    catalogLoading = true;
    $("catalogoServicos").setAttribute("aria-busy", "true");
    $("catalogoSkeleton").hidden = false;
    $("btnRecarregarCatalogo").hidden = true;
    notice("catalogoStatus", "Carregando serviços…");
    updateSummary();
    try {
      const { services } = await callApi("listarServicos", {});
      if (request !== catalogRequest) return false;
      const byId = new Map(services.map(item => [item.id, item]));
      for (const id of selections.keys()) {
        if (byId.has(id)) selections.set(id, byId.get(id));
        else selections.delete(id);
      }
      renderCatalog(services);
      notice("catalogoStatus", services.length ? "" : "Nenhum serviço está disponível no momento.");
      return true;
    } catch (error) {
      if (request === catalogRequest) {
        renderCatalog([]);
        selections.clear();
        notice("catalogoStatus", errorText(error, "Não foi possível carregar os serviços."), "error");
        $("btnRecarregarCatalogo").hidden = false;
      }
      return false;
    } finally {
      if (request === catalogRequest) {
        catalogLoading = false;
        $("catalogoServicos").setAttribute("aria-busy", "false");
        $("catalogoSkeleton").hidden = true;
        updateSummary();
      }
    }
  }

  async function reviewCatalog() {
    availability.invalidate();
    showStep(1);
    if (await loadCatalog()) notice("catalogoStatus", "O catálogo mudou. Confira os preços e as durações antes de confirmar novamente.", "warning");
  }

  function renderSlots(data) {
    const group = $("containerHoras");
    const choices = data.slotStates ?? data.slots.map(time => ({ time, state: "available" }));
    const available = new Set(data.slots);
    const mainButtons = new Map();
    const mirrorButtons = new Map();
    function selectTime(time) {
      const previous = mainButtons.get(startTime);
      if (previous) {
        previous.setAttribute("aria-pressed", "false");
        previous.querySelector("small").textContent = "";
      }
      mirrorButtons.get(startTime)?.setAttribute("aria-pressed", "false");
      const selected = mainButtons.get(time);
      selected.setAttribute("aria-pressed", "true");
      selected.querySelector("small").textContent = "Selecionado";
      mirrorButtons.get(time)?.setAttribute("aria-pressed", "true");
      startTime = time;
      updateSummary();
    }
    group.replaceChildren(...choices.map(({ time, state, reason }) => {
      const button = element("button", "jm-slot", time);
      button.type = "button";
      button.disabled = !available.has(time);
      const displayState = button.disabled ? reason ?? state : "available";
      button.dataset.state = displayState;
      button.setAttribute("aria-pressed", "false");
      const label = element("small", "", button.disabled ? slotLabels.get(displayState) ?? "Indisponível" : "");
      button.append(label);
      if (!button.disabled) {
        button.setAttribute("aria-label", time);
        button.onclick = () => selectTime(time);
        mainButtons.set(time, button);
      }
      return button;
    }));
    showSideTimes(mainButtons.size ? "" : "Sem vagas para esta combinação.");
    sideTimes.replaceChildren(...[...mainButtons.keys()].map(time => {
      const button = element("button", "jm-slot", time);
      button.type = "button";
      button.dataset.state = "available";
      // The main grid keeps the short label. The side controls announce their context.
      button.setAttribute("aria-label", `Selecionar ${time} no resumo`);
      button.setAttribute("aria-pressed", "false");
      button.onclick = () => selectTime(time);
      mirrorButtons.set(time, button);
      return button;
    }));
    $("vagasInfo").hidden = !choices.length;
  }

  const availability = latestRequest({
    clear(loading) {
      quote = startTime = undefined;
      $("containerHoras").replaceChildren();
      $("containerHoras").setAttribute("aria-busy", String(loading));
      $("loadingHoras").hidden = !loading;
      $("vagasInfo").hidden = $("btnRecarregarHoras").hidden = true;
      notice("msgEsgotado", loading ? "Consultando horários…" : "");
      showSideTimes(loading ? "Consultando horários…" : "Escolha uma data para consultar as vagas.", loading);
      updateSummary();
    },
    show(result) {
      $("loadingHoras").hidden = true;
      $("containerHoras").setAttribute("aria-busy", "false");
      quote = result;
      renderSlots(result);
      notice("msgEsgotado", result.slots.length ? "" : "Sem vagas para esta combinação. Escolha outra data ou ajuste os serviços.", "warning");
      updateSummary();
    },
    fail(error) {
      $("loadingHoras").hidden = true;
      $("containerHoras").setAttribute("aria-busy", "false");
      if (error.details === "catalog-changed") {
        void reviewCatalog();
        return;
      }
      notice("msgEsgotado", errorText(error, "Não foi possível consultar os horários."), "error");
      $("btnRecarregarHoras").hidden = false;
      showSideTimes("Não foi possível consultar os horários.");
    }
  });

  function refresh() {
    if (confirming || step !== 2) return;
    renderDates();
    if (!date || !selections.size) {
      availability.invalidate();
      notice("msgEsgotado", "Selecione uma data para consultar as vagas.");
      return;
    }
    return availability.run(() => callApi("consultarDisponibilidade", { date, serviceIds: serviceIds() }));
  }

  const dates = $("dias");
  let calendarDate;

  function renderDates() {
    const today = businessNow().date;
    if (calendarDate === today) return false;
    calendarDate = today;
    const buttons = [];
    for (let offset = 0; buttons.length < 5 && offset < 14; offset++) {
      const day = addDays(today, offset);
      const dow = weekday(day);
      if (!agenda.appointmentDays.includes(dow) && dow !== agenda.walkInDay) continue;
      const [, month, number] = day.split("-").map(Number);
      const walkIn = dow === agenda.walkInDay;
      const button = element("button", "jm-date");
      button.type = "button";
      button.dataset.date = day;
      button.disabled = true;
      button.setAttribute("aria-label", `${legacyDay(day)}${walkIn ? ", por ordem de chegada" : ""}`);
      button.setAttribute("aria-pressed", String(date === day));
      button.append(element("small", "", days[dow]), element("strong", "", number), element("small", "", months[month - 1]));
      button.onclick = () => {
        dates.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        date = day;
        void refresh();
      };
      buttons.push(button);
    }
    dates.replaceChildren(...buttons);
    if (!buttons.some(button => button.dataset.date === date)) date = undefined;
    $("avisoSabado").hidden = true;
    void callApi("consultarDiasFechados", { dates: buttons.map(button => button.dataset.date) }).then(({ closed }) => {
      if (calendarDate !== today) return;
      for (const button of buttons) {
        const day = button.dataset.date;
        const isClosed = closed.includes(day);
        const walkIn = weekday(day) === agenda.walkInDay;
        button.disabled = isClosed || walkIn;
        button.setAttribute("aria-label", `${legacyDay(day)}${isClosed ? ", fechado" : walkIn ? ", por ordem de chegada" : ""}`);
        if (isClosed) button.append(element("small", "", "Fechado"));
      }
      $("avisoSabado").hidden = !buttons.some(button => weekday(button.dataset.date) === agenda.walkInDay && !closed.includes(button.dataset.date));
    }).catch(() => {
      if (calendarDate !== today) return;
      calendarDate = undefined;
      notice("msgEsgotado", "Não foi possível consultar os dias disponíveis. Tente novamente.");
    });
    return true;
  }
  renderDates();

  const home = $("jmHome");
  home.href = "./" + location.search;
  home.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    guardReceiptExit(event);
  });
  $("jmHeroAgendar").onclick = $("navAgendar").onclick = focusBooking;
  $("navServicos").onclick = event => {
    if (confirming) {
      event.preventDefault();
      return;
    }
    if (step === 4) {
      event.preventDefault();
      if (!guardReceiptExit(event)) reloadBooking();
      return;
    }
    if (step !== 1) showStep(1);
    focusBooking(event);
  };
  $("jmContactWhatsApp").href = whatsAppContact;
  $("btnRecarregarCatalogo").onclick = loadCatalog;
  $("btnRecarregarHoras").onclick = refresh;
  $("editarSelecao").onclick = $("btnVoltarServicos").onclick = () => showStep(1);
  $("btnStep2").onclick = $("btnVoltarResumo").onclick = () => {
    if (confirming) return;
    const datesChanged = renderDates();
    showStep(2);
    if (datesChanged || !quote) void refresh();
  };
  $("btnAgendar").onclick = () => {
    if (renderDates()) {
      void refresh();
      return;
    }
    if (!canReview()) return;
    $("resumoServicos").textContent = quote.services.map(service => service.nome).join(", ");
    $("resumoDia").textContent = legacyDay(date);
    $("resumoHorario").textContent = startTime;
    $("resumoTotal").textContent = money(quote.totalPriceCents);
    $("resumoDuracao").textContent = `${quote.totalDurationMinutes} min`;
    notice("confirmMsg", "");
    showStep(3);
  };

  function showSuccess(booking, customerName) {
    confirmedBooking = { date: booking.date, id: booking.id };
    const label = legacyDay(booking.date);
    const names = booking.services.map(service => service.nome);
    $("sucessoNome").textContent = customerName;
    $("sucessoServicos").textContent = names.join(", ");
    $("sucessoDia").textContent = label;
    $("sucessoHorario").textContent = `${booking.startTime}–${booking.endTime}`;
    $("sucessoDuracao").textContent = `${booking.totalDurationMinutes} min`;
    $("sucessoTotal").textContent = money(booking.totalPriceCents);
    const receipt = `${booking.date}.${booking.id}.${booking.cancelSecret}`;
    $("comprovante").value = receipt;
    $("copiarComprovante").onclick = async () => {
      try {
        await navigator.clipboard.writeText(receipt);
        $("comprovanteMsg").textContent = "Comprovante copiado.";
      } catch {
        $("comprovante").select();
        $("comprovanteMsg").textContent = "Comprovante selecionado. Use a opção de copiar do dispositivo.";
      }
    };
    $("guardarComprovante").onclick = () => {
      const url = URL.createObjectURL(new Blob([receipt], { type: "text/plain" }));
      const link = element("a");
      link.href = url;
      link.download = "comprovante-jm.txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const text = `Horário agendado ✅️\n\nNome: ${customerName}\nServiços:\n${names.map(name => "- " + name).join("\n")}\nData: ${label}\nHorário: ${booking.startTime}\nTotal: ${money(booking.totalPriceCents)}`;
    $("abrirWhatsApp").href = `${whatsAppContact}?text=${encodeURIComponent(text)}`;
    showStep(4);
  }

  $("formConfirmacao").onsubmit = async event => {
    event.preventDefault();
    if (confirming || step !== 3 || !canReview()) return;
    const input = $("nome");
    const customerName = input.value.trim();
    if (!customerName) {
      notice("confirmMsg", "Informe seu nome para confirmar.", "error");
      input.focus();
      return;
    }
    const button = $("btnConfirmar");
    const label = button.textContent;
    confirming = button.disabled = $("btnVoltarResumo").disabled = true;
    button.textContent = "Confirmando…";
    notice("confirmMsg", "");
    let conflict = false;
    let changedCatalog = false;
    try {
      const data = { date, startTime, serviceIds: serviceIds(), customerName, quoteVersion: quote.quoteVersion };
      const hash = await fingerprint(data);
      const saved = pending ?? readPending();
      pending = saved?.hash === hash ? saved : { hash, key: randomKey() };
      storePending(pending);
      const booking = await callApi("confirmarAgendamento", { ...data, requestKey: pending.key });
      storePending(null);
      pending = undefined;
      if (booking.status !== "confirmed") {
        notice("confirmMsg", "Essa reserva já foi cancelada. Escolha outro horário para agendar de novo.", "warning");
        return;
      }
      showSuccess(booking, customerName);
    } catch (error) {
      changedCatalog = error.details === "catalog-changed";
      conflict = !changedCatalog && errorCode(error) === "failed-precondition";
      if (!conflict && !changedCatalog) {
        notice("confirmMsg", temporary(error) ? "Falha temporária. Confirme de novo para recuperar a mesma reserva."
          : errorText(error, "Não foi possível confirmar. Confira os dados e tente novamente."), "error");
      }
    } finally {
      confirming = false;
      button.disabled = step === 4;
      $("btnVoltarResumo").disabled = false;
      button.textContent = label;
      if (changedCatalog) await reviewCatalog();
      else if (conflict) {
        showStep(2);
        await refresh();
        if (quote) notice("msgEsgotado", "Este horário não está mais disponível. Escolha outro.", "warning");
      }
    }
  };
  $("btnNovoAgendamento").onclick = event => {
    if (!guardReceiptExit(event)) reloadBooking();
  };
  document.addEventListener("agenda:changed", refresh);
  document.addEventListener("catalog:changed", () => {
    if (step === 1) {
      availability.invalidate();
      void loadCatalog();
    } else if (step < 4) {
      void reviewCatalog();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && step === 2 && renderDates()) void refresh();
  });
  void loadCatalog();

  return function showCancelledBooking(cancelledDate, cancelledId) {
    if (step !== 4 || confirmedBooking?.date !== cancelledDate || confirmedBooking.id !== cancelledId) return;
    $("sucessoTitle").textContent = "Reserva cancelada";
    $("sucessoMark").hidden = true;
    $("comprovantePainel").hidden = true;
    $("comprovante").value = "";
    $("copiarComprovante").onclick = null;
    $("guardarComprovante").onclick = null;
    $("abrirWhatsApp").hidden = true;
    $("abrirWhatsApp").removeAttribute("href");
  };
}
