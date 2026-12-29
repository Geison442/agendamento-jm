import { addDays, businessNow, weekday } from "../agenda.mjs";
import { $, element } from "./ui.mjs";

const dayFormat = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
});
const monthFormat = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const asDate = value => new Date(value + "T12:00:00Z");
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith("0000");
export const adminDateLabel = value => dayFormat.format(asDate(value));

export function installAdminCalendar(onDateChange) {
  const input = $("adminDataFiltro");
  const days = $("adminMesDias");
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  let month;
  let selected;

  function render(reference = input.value) {
    const today = businessNow().date;
    month = reference.slice(0, 7);
    const first = month + "-01";
    $("adminMes").textContent = monthFormat.format(asDate(first));
    const children = Array.from({ length: weekday(first) }, () => element("span"));
    for (let date = first; date.startsWith(month + "-"); date = addDays(date, 1)) {
      const button = element("button", "", String(Number(date.slice(8))));
      button.type = "button";
      button.dataset.date = date;
      button.tabIndex = date === reference ? 0 : -1;
      button.setAttribute("aria-label", adminDateLabel(date));
      button.setAttribute("aria-pressed", String(date === input.value));
      if (date === today) button.setAttribute("aria-current", "date");
      button.onclick = () => select(date, true, true);
      children.push(button);
    }
    days.replaceChildren(...children);
  }

  function select(date, focusDay = false, notify = true) {
    input.value = selected = validDate(date) ? date : selected ?? businessNow().date;
    date = selected;
    $("adminDiaSelecionado").textContent = adminDateLabel(date);
    render(date);
    if (focusDay) days.querySelector('[tabindex="0"]').focus({ preventScroll: true });
    if (notify) onDateChange();
  }

  function moveMonth(offset) {
    const first = asDate(month + "-01");
    first.setUTCMonth(first.getUTCMonth() + offset);
    const date = first.toISOString().slice(0, 10);
    if (validDate(date)) render(date);
  }

  days.onkeydown = event => {
    const offset = offsets[event.key];
    if (!offset || !event.target.dataset.date) return;
    event.preventDefault();
    const date = addDays(event.target.dataset.date, offset);
    if (!validDate(date)) return;
    render(date);
    days.querySelector('[tabindex="0"]').focus();
  };
  $("adminMesAnterior").onclick = () => moveMonth(-1);
  $("adminMesSeguinte").onclick = () => moveMonth(1);
  $("adminDiaAnterior").onclick = () => select(addDays(input.value, -1));
  $("adminDiaSeguinte").onclick = () => select(addDays(input.value, 1));
  $("adminHoje").onclick = () => select(businessNow().date);
  input.onchange = () => select(input.value || businessNow().date);
  return { select };
}
