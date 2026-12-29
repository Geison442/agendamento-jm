import { installAdmin } from "./admin.mjs";
import { installBooking } from "./booking.mjs";
import { installCancellation } from "./cancellation.mjs";
import { $ } from "./ui.mjs";

try {
  const { callApi, session } = await import("./firebase.mjs");
  const showCancelledBooking = installBooking(callApi);
  installCancellation(callApi, showCancelledBooking);
  installAdmin(callApi, session);
  $("btnAdminGear").disabled = false;
} catch {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  $("appStatus").textContent = local
    ? "Não foi possível iniciar a agenda. No ambiente local, use o endereço com ?emulator=1."
    : "Não foi possível iniciar a agenda. Recarregue a página para tentar novamente.";
  $("appStatus").hidden = false;
  $("catalogoSkeleton").hidden = true;
  $("catalogoServicos").setAttribute("aria-busy", "false");
}
