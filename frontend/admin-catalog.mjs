import { $, element, money } from "./ui.mjs";

const normalized = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim();

export function installAdminCatalog(mutate) {
  const drawer = $("modalServico");
  const form = $("formServico");
  const filter = $("filtroCategoriaServicos");
  const search = $("buscaServicosAdmin");
  const list = $("listaServicosAdmin");
  const add = $("btnNovoServico");
  const id = $("servicoId");
  const name = $("servicoNome");
  const description = $("servicoDescricao");
  const category = $("servicoCategoria");
  const price = $("servicoPreco");
  const duration = $("servicoDuracao");
  const order = $("servicoOrdem");
  const active = $("servicoAtivo");
  const save = $("btnSalvarServico");
  const title = $("servicoFormularioTitulo");
  let services;
  let editedId;

  function showError(message = "") {
    const notice = $("servicoStatus");
    notice.textContent = message;
    notice.hidden = !message;
  }

  function open(item) {
    form.reset();
    editedId = id.value = item?.id ?? "";
    showError();
    title.textContent = item ? "Editar serviço" : "Novo serviço";
    if (item) {
      name.value = item.name;
      description.value = item.description;
      category.value = item.category;
      price.value = (item.priceCents / 100).toFixed(2).replace(".", ",");
      duration.value = item.durationMinutes;
      order.value = item.displayOrder;
      active.checked = item.active;
    }
    drawer.showModal();
    title.focus({ preventScroll: true });
  }

  function draw() {
    if (!services) return;
    const term = normalized(search.value);
    const rows = services.filter(item => (!filter.value || item.category === filter.value) && normalized(item.name).includes(term))
      .map(item => {
        const row = element("li", "ad-service-row");
        const details = element("div");
        details.append(element("strong", "", item.name),
          element("p", "ad-muted", `${item.category} · Ordem ${item.displayOrder}`));
        if (item.description) details.append(element("p", "ad-muted", item.description));

        const pricing = element("div", "ad-price");
        pricing.append(element("strong", "", money(item.priceCents)), element("p", "ad-muted", `${item.durationMinutes} min`));
        const badge = element("span", "ad-badge", item.active ? "Ativo" : "Inativo");
        badge.dataset.active = String(item.active);
        const edit = element("button", "ad-button ad-secondary", "Editar");
        edit.type = "button";
        edit.dataset.service = item.id;
        edit.onclick = () => open(item);
        row.append(details, pricing, badge, edit);
        return row;
      });
    list.replaceChildren(...(rows.length ? rows : [element("li", "ad-empty", "Nenhum serviço encontrado. Ajuste a busca ou a categoria.")]));
  }

  function render(data) {
    services = data.services;
    const chosen = filter.value;
    filter.replaceChildren(new Option("Todas as categorias", ""), ...data.categories.map(value => new Option(value, value)));
    if (data.categories.includes(chosen)) filter.value = chosen;
    $("categoriasServicos").replaceChildren(...data.categories.map(value => new Option(value, value)));
    draw();
  }

  function reset() {
    services = undefined;
    editedId = "";
    if (drawer.open) drawer.close();
    form.reset();
    id.value = "";
    search.value = "";
    filter.replaceChildren(new Option("Todas as categorias", ""));
    $("categoriasServicos").replaceChildren();
    showError();
  }

  drawer.addEventListener("close", () => {
    form.reset();
    id.value = "";
    showError();
    if ($("adminPanel").hidden) return;
    const edit = [...list.querySelectorAll("[data-service]")].find(button => button.dataset.service === editedId);
    (edit ?? add).focus();
  });
  drawer.addEventListener("cancel", event => { if (save.disabled) event.preventDefault(); });
  $("btnFecharServico").onclick = $("btnCancelarEdicao").onclick = () => { if (!save.disabled) drawer.close(); };
  add.onclick = () => open();
  filter.onchange = search.oninput = draw;
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(price.value.trim());
    if (!match) {
      showError("Informe o preço em reais com até duas casas decimais.");
      price.focus();
      return;
    }
    showError();
    const priceCents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
    const data = {
      ...(id.value && { id: id.value }), name: name.value.trim(), description: description.value.trim(),
      category: category.value.trim(), priceCents, durationMinutes: Number(duration.value),
      displayOrder: Number(order.value), active: active.checked
    };
    if (await mutate(save, "salvarServico", data, "Não foi possível salvar o serviço.", "Serviço salvo.", { serviceForm: true })) drawer.close();
  };

  return { render, reset, showError, clear: () => { services = undefined; } };
}
