import { legacyDay } from "../agenda.mjs";
import { $, errorCode, errorText } from "./ui.mjs";

export function installCancellation(callApi, onCancelled) {
  const modal = $("modalCancelamento");
  const openers = [$("linkCancelar"), $("sideCancelLink")];
  const proofInput = $("cancelComprovante");
  const review = $("btnRevisarCancelamento");
  const confirm = $("btnConfirmarCancelamento");
  const back = $("btnVoltarCancelamento");
  const close = $("btnFecharModal");
  let proof;
  let busy = false;
  let opener;

  function show(text, tone = "error") {
    const message = $("cancelMsg");
    message.textContent = text;
    message.dataset.tone = tone;
    message.hidden = !text;
  }

  function showEntry() {
    proof = undefined;
    $("cancelEntrada").hidden = review.hidden = false;
    $("cancelRevisao").hidden = confirm.hidden = back.hidden = true;
    show("");
  }

  function open(event) {
    event.preventDefault();
    opener = event.currentTarget;
    proofInput.value = "";
    proofInput.removeAttribute("aria-invalid");
    showEntry();
    modal.showModal();
    proofInput.focus();
  }
  for (const link of openers) link.addEventListener("click", open);
  close.onclick = () => { if (!busy) modal.close(); };
  modal.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  modal.addEventListener("close", () => {
    proof = undefined;
    proofInput.value = "";
    opener?.focus();
  });
  proofInput.oninput = () => proofInput.removeAttribute("aria-invalid");
  back.onclick = () => { showEntry(); proofInput.focus(); };

  $("formCancelamento").onsubmit = event => {
    event.preventDefault();
    if (busy || review.hidden) return;
    const match = /^(\d{4}-\d{2}-\d{2})\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43})$/.exec(proofInput.value.trim());
    const date = match?.[1];
    const parsed = date && new Date(`${date}T00:00:00Z`);
    if (!parsed || Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) {
      proofInput.setAttribute("aria-invalid", "true");
      show("Cole o comprovante completo recebido na confirmação.");
      proofInput.focus();
      return;
    }
    proof = { date, id: match[2], cancelSecret: match[3] };
    $("cancelData").textContent = legacyDay(date);
    $("cancelEntrada").hidden = review.hidden = true;
    $("cancelRevisao").hidden = confirm.hidden = back.hidden = false;
    show("");
    $("cancelAviso").focus();
  };

  confirm.onclick = async () => {
    if (!proof || busy) return;
    busy = confirm.disabled = back.disabled = close.disabled = true;
    confirm.textContent = "Cancelando…";
    try {
      await callApi("cancelarAgendamento", proof);
      onCancelled(proof.date, proof.id);
      proof = undefined;
      proofInput.value = "";
      $("cancelRevisao").hidden = confirm.hidden = back.hidden = true;
      show("Agendamento cancelado.", "success");
      close.disabled = false;
      close.focus();
      document.dispatchEvent(new Event("agenda:changed"));
    } catch (error) {
      const invalidProof = errorCode(error) === "not-found";
      if (invalidProof) {
        showEntry();
        proofInput.setAttribute("aria-invalid", "true");
        proofInput.focus();
      }
      show(invalidProof ? "Não foi possível validar o comprovante. Confira o código e repita."
        : errorText(error, "Não foi possível cancelar a reserva. Tente novamente."));
    } finally {
      busy = confirm.disabled = back.disabled = close.disabled = false;
      confirm.textContent = "Cancelar reserva";
    }
  };
}
