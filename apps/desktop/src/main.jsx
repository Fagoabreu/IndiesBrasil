import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const pageSize = 20;
const sections = { games: "Jogos", studios: "Estúdios" };

async function loadCatalog(section, page, search, signal) {
  if (isTauri()) {
    return invoke("list_catalog", { section, page, search });
  }
  const query = new URLSearchParams({ page, limit: pageSize, search });
  const response = await fetch(`/api/v1/${section}?${query}`, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("Falha na consulta do catálogo.");
  return response.json();
}

function mediaUrl(value) {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value, "https://jogos.social.br");
    if (url.protocol === "https:" && ["jogos.social.br", "res.cloudinary.com"].includes(url.hostname)) {
      return url.href;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function CatalogCard({ item, section }) {
  const image = mediaUrl(section === "games" ? item.cover_url : item.banner_url || item.logo_url);
  const description = section === "games" ? item.short_description : item.pitch || item.description;
  return (
    <article className="card">
      {image && <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <div className="card-body">
        <h2>{item.name}</h2>
        {section === "games" && item.studio_name && <p className="studio">{item.studio_name}</p>}
        {description && <p>{description}</p>}
      </div>
    </article>
  );
}

/**
 * Curso na biblioteca.
 *
 * Não reaproveita `CatalogCard` porque curso não tem `name` nem
 * `studio_name`: tem `title` e o `username` de quem publicou. Forçar o mesmo
 * componente faria um dos dois mostrar campos vazios.
 */
function CourseCard({ course }) {
  const image = mediaUrl(course.cover_url);
  const lessons = Number(course.lesson_count);
  return (
    <article className="card">
      {image && <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <div className="card-body">
        <h2>{course.title}</h2>
        {course.owner_username && <p className="studio">por {course.owner_username}</p>}
        {course.description && <p>{course.description}</p>}
        {lessons > 0 && <p className="note">{lessons === 1 ? "1 aula" : `${lessons} aulas`}</p>}
      </div>
    </article>
  );
}

/**
 * O que a pessoa já escolheu: jogos que segue e cursos em que se inscreveu.
 *
 * A leitura passa pelo Rust (`desktop_library`) porque o token vive no cofre do
 * sistema: o webview nunca vê a credencial. É também o único caminho em que o
 * token de acesso vencido é renovado sem a pessoa perceber — o `invoke` devolve
 * sucesso mesmo quando o servidor respondeu `401` na primeira tentativa.
 *
 * Fora do aplicativo (janela do navegador durante o desenvolvimento) o comando
 * não existe, então a aba nem aparece.
 */
function DesktopLibrary() {
  const [attempt, setAttempt] = useState(0);
  // Mesmo padrão do catálogo: o resultado guarda a tentativa que o produziu.
  // Assim não há `setState` síncrono no efeito — só a resposta da promessa, que
  // é o que o lint de hooks exige e o que evita um render extra a cada clique.
  const [entry, setEntry] = useState(null);

  useEffect(() => {
    let cancelled = false;
    invoke("desktop_library")
      .then((payload) => {
        if (cancelled) return;
        // Formato inesperado vira lista vazia em vez de tela quebrada: o mesmo
        // cuidado do catálogo, aqui sem poder distinguir os dois tipos.
        const games = Array.isArray(payload?.games) ? payload.games : [];
        const courses = Array.isArray(payload?.courses) ? payload.courses : [];
        setEntry({ attempt, games, courses });
      })
      .catch((message) => {
        if (cancelled) return;
        setEntry({
          attempt,
          error: typeof message === "string" && message ? message : "Não foi possível carregar sua biblioteca.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const result = entry?.attempt === attempt ? entry : null;
  const empty = result?.games?.length === 0 && result?.courses?.length === 0;

  return (
    <section aria-labelledby="library-heading">
      <div className="toolbar">
        <h1 id="library-heading">Biblioteca</h1>
        <button type="button" disabled={!result || result.error} onClick={() => setAttempt(attempt + 1)}>
          Atualizar
        </button>
      </div>
      {!result && <p role="status">Carregando biblioteca…</p>}
      {result?.error && (
        <div role="alert">
          <p>{result.error}</p>
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            Tentar novamente
          </button>
        </div>
      )}
      {empty && <p role="status">Sua biblioteca está vazia. Siga um jogo ou inscreva-se num curso em jogos.social.br.</p>}
      {result?.games?.length > 0 && (
        <section aria-label="Jogos que você segue">
          <p className="group-label">Jogos que você segue</p>
          <div className="grid">
            {result.games.map((item) => (
              <CatalogCard key={item.id} item={item} section="games" />
            ))}
          </div>
        </section>
      )}
      {result?.courses?.length > 0 && (
        <section aria-label="Cursos em que você se inscreveu">
          <p className="group-label">Cursos em que você se inscreveu</p>
          <div className="grid">
            {result.courses.map((item) => (
              <CourseCard key={item.id} course={item} />
            ))}
          </div>
        </section>
      )}
    </section>
  );
}

function DesktopAccount() {
  const [account, setAccount] = useState(null);
  // `account` nulo não quer dizer "fora da conta": na abertura a janela ainda não
  // perguntou nada ao Rust. Sem este estado ela mostrava "Entrar" para quem tinha
  // sessão no cofre, e o clique esbarrava num login recusado pelo próprio Rust.
  const [restoring, setRestoring] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // Só uma sessão que chegou a ser confirmada pode "terminar". A primeira
  // verificação, quando não há nada guardado, só descobre que não há conta.
  const confirmed = useRef(false);

  useEffect(() => {
    // Enquanto o navegador está aberto, a resposta desta verificação seria a de
    // antes do login — e apagaria o nome de usuário recém-obtido.
    if (pending) return;
    let cancelled = false;
    async function verify() {
      try {
        const active = await invoke("desktop_account");
        if (cancelled) return;
        if (active) {
          confirmed.current = true;
          setAccount(active);
          setError("");
        } else {
          setAccount(null);
          if (confirmed.current) {
            confirmed.current = false;
            setError("Sua sessão terminou. Entre novamente.");
          }
        }
      } catch {
        // Falha de conexão não invalida a credencial guardada — mas depois de
        // confirmada, o silêncio faria a pessoa achar que continua logada.
        if (!cancelled && confirmed.current) setError("Sem conexão com o servidor.");
      } finally {
        if (!cancelled) setRestoring(false);
      }
    }
    verify();
    const interval = window.setInterval(verify, 60_000);
    window.addEventListener("focus", verify);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", verify);
    };
  }, [pending]);

  async function changeSession() {
    setPending(true);
    setError("");
    try {
      if (account) {
        await invoke("desktop_logout");
        confirmed.current = false;
        setAccount(null);
      } else {
        // Com sessão guardada, o Rust confirma o par do cofre em vez de recusar:
        // é o caso em que a abertura não conseguiu falar com o servidor.
        const active = await invoke("desktop_login");
        confirmed.current = true;
        setAccount(active);
      }
    } catch (message) {
      setError(typeof message === "string" ? message : "Não foi possível alterar a sessão.");
    } finally {
      setPending(false);
    }
  }

  const label = restoring ? "Verificando…" : pending ? (account ? "Saindo…" : "Aguardando navegador…") : account ? "Sair" : "Entrar";

  return (
    <div className="account">
      {account && <span>{account.username}</span>}
      <button type="button" disabled={pending || restoring} onClick={changeSession}>
        {label}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

function App() {
  const [section, setSection] = useState("games");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const requestKey = JSON.stringify([section, page, search, attempt]);
  const current = result?.key === requestKey ? result : null;

  useEffect(() => {
    // A biblioteca não é catálogo: ela carrega pelo Rust, com o token do cofre,
    // e tem o próprio estado de carregamento.
    if (section === "library") return;
    const request = new AbortController();
    loadCatalog(section, page, search, request.signal)
      .then((items) => {
        if (!Array.isArray(items)) throw new Error("Formato inesperado.");
        if (!request.signal.aborted) setResult({ key: requestKey, items });
      })
      .catch(() => {
        if (!request.signal.aborted) setResult({ key: requestKey, error: true });
      });
    return () => request.abort();
  }, [section, page, search, requestKey]);

  return (
    <main>
      <header>
        <div className="brand">Jogos Social</div>
        <nav aria-label="Seções">
          {Object.entries(sections).map(([id, title]) => (
            <button
              key={id}
              aria-pressed={section === id}
              onClick={() => {
                setSection(id);
                setPage(1);
              }}
            >
              {title}
            </button>
          ))}
          {isTauri() && (
            <button aria-pressed={section === "library"} onClick={() => setSection("library")}>
              Biblioteca
            </button>
          )}
        </nav>
        {isTauri() && <DesktopAccount />}
      </header>
      {section === "library" ? (
        <DesktopLibrary />
      ) : (
        <section aria-labelledby="catalog-heading">
          <div className="toolbar">
            <h1 id="catalog-heading">{sections[section]}</h1>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(draft.trim());
                setPage(1);
              }}
            >
              <input
                aria-label="Buscar no catálogo"
                placeholder="Buscar no catálogo"
                value={draft}
                maxLength={120}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit">Buscar</button>
            </form>
          </div>
          {!current && <p role="status">Carregando catálogo…</p>}
          {current?.error && (
            <div role="alert">
              <p>Não foi possível carregar o catálogo.</p>
              <button onClick={() => setAttempt(attempt + 1)}>Tentar novamente</button>
            </div>
          )}
          {current?.items && (
            <>
              {current.items.length === 0 && <p role="status">Nenhum resultado nesta página.</p>}
              <div className="grid">
                {current.items.map((item) => (
                  <CatalogCard key={item.id} item={item} section={section} />
                ))}
              </div>
              {(page > 1 || current.items.length === pageSize) && (
                <nav className="pagination" aria-label="Páginas do catálogo">
                  <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                    Anterior
                  </button>
                  <span>Página {page}</span>
                  <button disabled={current.items.length < pageSize} onClick={() => setPage(page + 1)}>
                    Próxima
                  </button>
                </nav>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
