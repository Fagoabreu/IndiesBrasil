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
        <nav aria-label="Catálogo">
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
        </nav>
        {isTauri() && <DesktopAccount />}
      </header>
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
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
