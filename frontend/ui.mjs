export const $ = id => document.getElementById(id);

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const money = cents => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
export const errorCode = error => String(error?.code ?? "").split("/").at(-1);
export const temporary = error => ["unavailable", "deadline-exceeded", "network-request-failed", "aborted", "resource-exhausted"].includes(errorCode(error));

export function errorText(error, fallback) {
  if (temporary(error)) return "Conexão temporariamente indisponível. Tente novamente.";
  if (["failed-precondition", "invalid-argument", "already-exists"].includes(errorCode(error))) return error.message;
  return fallback;
}

export function latestRequest({ clear, show, fail }) {
  let version = 0;
  return {
    invalidate() {
      version++;
      clear(false);
    },
    async run(load) {
      const request = ++version;
      clear(true);
      try {
        const data = await load();
        if (version === request) show(data);
      } catch (error) {
        if (version === request) fail(error);
      }
    }
  };
}
