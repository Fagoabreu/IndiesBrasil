import { createRouter } from "next-connect";
import controller from "infra/controller";
import { NotFoundError } from "infra/errors";
import { playPathFromSegments } from "lib/gamePlay";
import gameBuild from "models/gameBuild";

/**
 * `GET /api/v1/builds/[id]/play` — o player de build web.
 *
 * Duas rotas no mesmo arquivo, separadas pelo que vem depois de `/play`:
 *
 * - **sem caminho**: devolve o endereço do `iframe` (JSON). É a página do jogo
 *   pedindo "posso jogar isto?" — aqui acontecem as checagens de verdade
 *   (bloqueio, `ready`, licença), com a sessão de quem pediu.
 * - **com caminho**: entrega um arquivo do pacote (`index.html`, o `.wasm`, o
 *   atlas). A autorização vem do **token no caminho**, não do cookie: o jogo roda
 *   num `iframe` com origem opaca, então cada `fetch` que ele faz chega sem
 *   sessão (`lib/playToken.js`).
 *
 * O token fica no caminho, e não na query, porque o `index.html` referencia os
 * outros arquivos por caminho relativo: `game.js` resolve para o mesmo diretório
 * e herda o token. Na query string o segundo arquivo já viria sem assinatura.
 *
 * O arquivo **passa** por aqui, ao contrário do download: um zip não tem URL por
 * arquivo, e é o preço de rodar no navegador. O corpo sai em stream, então o
 * processo não segura o jogo inteiro na memória.
 */
export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_build"), getHandler)
  .handler(controller.errorHandlers);

function segmentsOf(request) {
  const segments = request.query.path;

  if (!segments) return [];
  if (Array.isArray(segments)) return segments;

  return [segments];
}

async function getHandler(request, response) {
  const buildId = request.query.id;
  const segments = segmentsOf(request);
  const userId = request.context.user?.id ?? null;

  if (segments.length === 0) {
    const session = await gameBuild.authorizePlay(buildId, userId);

    response.setHeader("Cache-Control", "no-store");

    return response.status(200).json(session);
  }

  const [token, ...rest] = segments;
  const path = playPathFromSegments(rest);

  // Caminho em segmentos que não normaliza (`..`, barra, caminho absoluto) não é
  // "raiz do pacote": é alguém tentando sair dela. A resposta é a mesma de um
  // arquivo que não existe no manifesto.
  if (rest.length > 0 && !path) {
    throw new NotFoundError({
      message: "Este arquivo não faz parte do jogo.",
      action: "Recarregue a página do jogo e abra o player de novo.",
    });
  }

  const file = await gameBuild.resolvePlayFile({ buildId, token, path });

  setFileHeaders(response, file);
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

  return file.stream.pipe(response);
}

/**
 * Cabeçalhos de um arquivo do pacote.
 *
 * `Content-Type` vem do manifesto (`lib/gamePlay.js`): o motor precisa receber
 * JS como JS e WASM como WASM — com `nosniff`, um `application/octet-stream`
 * faz o navegador recusar o arquivo.
 *
 * `Access-Control-Allow-Origin: *` não abre nada: o que autoriza é o token no
 * caminho, e a resposta não carrega credencial nenhuma. Sem ele, porém, o
 * `fetch` que o motor faz de dentro do `iframe` (origem opaca) não consegue ler
 * o corpo, e o jogo trava no carregamento.
 */
function setFileHeaders(response, file) {
  response.setHeader("Content-Type", file.content_type);
  response.setHeader("Content-Length", String(file.size));
  response.setHeader("Cache-Control", "private, max-age=300");
  response.setHeader("X-Content-Type-Options", "nosniff");

  // Documento do jogo: a política abaixo vale mesmo que a página esqueça o
  // atributo `sandbox` do `iframe`. Origem opaca, sem acesso a cookie, sem
  // navegar o site por cima da plataforma.
  if (/\.html?$/i.test(file.path)) {
    response.setHeader("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-pointer-lock allow-downloads");
  }
}
