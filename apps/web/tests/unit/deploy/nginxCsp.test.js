import fs from "node:fs";
import path from "node:path";

import { parseDesktopRequest } from "@/lib/desktop-authorization";

/**
 * A CSP de produção mora **fora** da aplicação (`deploy/nginx/indies.https.conf`)
 * e só o nginx a aplica. `npm run dev` não tem CSP nenhuma, então uma diretiva
 * estreita nunca aparece em lint, em teste de componente ou na máquina de quem
 * desenvolve: aparece no navegador de quem usa o site publicado.
 *
 * Foi assim que o login do aplicativo desktop parou de funcionar. A página
 * `pages/desktop/autorizar.jsx` envia um `<form method="post">` para
 * `/api/v1/desktop/authorize`, e o handler responde `303` para
 * `http://127.0.0.1:<porta>/callback` — o loopback onde o aplicativo espera. O
 * `form-action` governa o endereço do formulário **e cada redirect que ele
 * segue**, então com `form-action 'self'` o Chrome aceitava o POST, emitia o
 * `code` e bloqueava o redirect. O sintoma não parece um problema de CSP: o
 * botão "Autorizar aplicativo" não muda nada na tela, nada aparece em Network a
 * não ser o `303`, o `code` expira em 2 minutos sem uso e o aplicativo segue
 * esperando o callback.
 */
const NGINX_CONF = path.join(process.cwd(), "../../deploy/nginx/indies.https.conf");

function directive(name) {
  const conf = fs.readFileSync(NGINX_CONF, "utf8");
  const header = /add_header Content-Security-Policy "([^"]+)"/.exec(conf);
  expect(header).not.toBeNull();
  const found = header[1]
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `));
  expect(found).toBeDefined();
  return found.slice(name.length + 1).split(/\s+/);
}

describe("CSP de produção (deploy/nginx/indies.https.conf)", () => {
  test("o formulário de autorização pode seguir o redirect para o loopback", () => {
    expect(directive("form-action")).toEqual(expect.arrayContaining(["'self'", "http://127.0.0.1:*"]));
  });

  test("a origem liberada é a que `parseDesktopRequest` aceita", () => {
    const request = parseDesktopRequest({
      redirect_uri: "http://127.0.0.1:12685/callback",
      code_challenge: "A".repeat(43),
      state: "B".repeat(43),
    });
    expect(request).not.toBeNull();

    // A porta é sorteada pelo aplicativo a cada execução (`127.0.0.1:12685`,
    // `:14768`, ...), então a CSP não pode fixar uma: `:*`.
    const callback = new URL(request.redirect_uri);
    expect(callback.protocol).toBe("http:");
    expect(callback.hostname).toBe("127.0.0.1");
    expect(directive("form-action")).toContain(`${callback.protocol}//${callback.hostname}:*`);
  });
});
