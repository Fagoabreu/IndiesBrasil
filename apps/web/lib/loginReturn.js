/**
 * Para onde a página de login manda a pessoa depois de autenticar.
 *
 * `?next=` existe para não perder o fio de quem foi interrompido no meio de uma
 * página — o "Baixar o jogo" de `/jogos/[slug]` manda ao login quem ainda não tem
 * sessão e o caminho volta junto. Como o valor vem da URL, é entrada de terceiro
 * e alimenta um `router.push`: aceitar qualquer coisa seria um open redirect
 * servido pela própria página de login (o mesmo cuidado que `desktopReturnPath`
 * toma com o pedido do aplicativo).
 *
 * O que passa é caminho interno: começa com `/`, não é protocol-relative
 * (`//evil.example`) nem usa barra invertida — que o navegador normaliza como se
 * fosse `/` — e não carrega espaço, tabulação ou quebra de linha. O resto volta
 * para a raiz.
 */
export function loginReturnPath(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  if (value.startsWith("//") || value.startsWith("/\\")) return "/";
  // Barra invertida em qualquer posição (o navegador a normaliza como `/`),
  // espaço e caracteres de controle: nada disso pertence a um caminho interno.
  const dirty = Array.from(value).some((char) => char === "\\" || char.trim() === "" || char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
  return dirty ? "/" : value;
}
