import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { PageLayout, Heading, Flash, Button, Spinner } from "@primer/react";
import { VerifiedIcon } from "@primer/octicons-react";

import { useUser } from "@/context/UserContext";
import { formatCnpj, verificationKindLabel } from "@/lib/verification";
import { formatDateTimeBR, SHORT_DATE_TIME } from "@/lib/dateFormat";
import styles from "./index.module.css";

/**
 * O que foi conferido, em texto de tela.
 *
 * O selo de CNPJ mostra o número com máscara; o de domínio mostra o próprio
 * domínio. São provas de naturezas diferentes e a fila não pode formatar as
 * duas como CNPJ — `formatCnpj("estudio.com.br")` devolveria o texto como veio,
 * mas o campo se chamaria CNPJ em toda a tela.
 */
function evidenceLabel(item) {
  return item.kind === "site_domain" ? item.evidence : formatCnpj(item.evidence);
}

/**
 * Fila de conferência dos selos de estúdio.
 *
 * Duas listas, porque são duas decisões diferentes:
 *
 * - **pendentes**: o estúdio pediu o selo e a administração precisa conferir o
 *   CNPJ contra a base pública da Receita antes de decidir;
 * - **concedidos**: o que já está valendo, com a saída de revogação — sem ela o
 *   selo seria uma promessa que não se desfaz quando o CNPJ muda de dono.
 *
 * `note` é obrigatório nos dois sentidos. Aprovar sem motivo deixa a decisão
 * irrevisável, e é exatamente a pergunta que a moderação recebe depois.
 *
 * O nome do selo na tela é **"CNPJ conferido"**, e a explicação repete isso: o
 * que foi conferido é o número contra a base pública, não a titularidade nem a
 * qualidade do estúdio. Ver `docs/verificacao-de-membros.md`.
 */
export default function VerificationsAdminPage() {
  const router = useRouter();
  const { user, loadingUser } = useUser();
  const isAdmin = Boolean(user?.features?.includes("read:admin"));

  const [pending, setPending] = useState([]);
  const [approved, setApproved] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  /** Nota digitada por verificação e ação em andamento. */
  const [notes, setNotes] = useState({});
  const [actingId, setActingId] = useState(null);

  const reload = useCallback(async () => {
    const [pendingRes, approvedRes] = await Promise.all([
      fetch("/api/v1/verifications?status=pending", { credentials: "include" }),
      fetch("/api/v1/verifications?status=approved", { credentials: "include" }),
    ]);

    if (pendingRes.ok) {
      const data = await pendingRes.json();
      setPending(Array.isArray(data) ? data : []);
    }

    if (approvedRes.ok) {
      const data = await approvedRes.json();
      setApproved(Array.isArray(data) ? data : []);
    }
  }, []);

  useEffect(() => {
    if (loadingUser) return;
    if (!isAdmin) return;

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);

      try {
        await reload();
      } catch {
        if (!cancelled) setError("Erro ao carregar as verificações.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, loadingUser, reload]);

  function noteFor(id) {
    return notes[id] ?? "";
  }

  async function decide(id, status) {
    setError(null);
    setSuccess(null);
    setActingId(id);

    try {
      const response = await fetch(`/api/v1/verifications/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status, note: noteFor(id) }),
      });
      const data = await response.json();

      if (!response.ok) throw new Error(data.message || "Erro ao registrar a decisão.");

      setSuccess(status === "approved" ? `Selo concedido a ${data.target_name}.` : `Pedido de ${data.target_name} recusado.`);
      setNotes((current) => ({ ...current, [id]: "" }));
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setActingId(null);
    }
  }

  async function revoke(id) {
    setError(null);
    setSuccess(null);
    setActingId(id);

    try {
      const response = await fetch(`/api/v1/verifications/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "revoke", note: noteFor(id) }),
      });
      const data = await response.json();

      if (!response.ok) throw new Error(data.message || "Erro ao revogar o selo.");

      setSuccess(`Selo de ${data.target_name} revogado.`);
      setNotes((current) => ({ ...current, [id]: "" }));
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setActingId(null);
    }
  }

  if (loadingUser) {
    return (
      <div className={styles.loading}>
        <Spinner size="large" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <PageLayout>
        <PageLayout.Content width="medium">
          <Heading as="h2">Verificações</Heading>
          <Flash variant="danger">Acesso restrito a administradores.</Flash>
          <Button onClick={() => router.push("/")}>Voltar para a home</Button>
        </PageLayout.Content>
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <PageLayout.Content width="large">
        <div className={styles.header}>
          <VerifiedIcon size={20} />
          <Heading as="h2">Verificações</Heading>
        </div>

        <p className={styles.hint}>
          Confira o CNPJ na base pública da Receita antes de decidir. O selo se chama <strong>CNPJ conferido</strong> porque é isso que ele atesta: o
          número existe e foi conferido — não que o estúdio seja o titular dele nem que a empresa seja confiável. Toda decisão exige um motivo; é ele
          que explica o selo depois. O selo <strong>Domínio verificado</strong> não passa por aqui: o estúdio publica um registro TXT e a conferência
          é automática — só aparece nesta lista se o administrador precisar revogá-lo.
        </p>

        {error && <Flash variant="danger">{error}</Flash>}
        {success && <Flash variant="success">{success}</Flash>}

        {/* ---- Pedidos pendentes ---- */}
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>
            Aguardando conferência
            {pending.length > 0 && <span className={styles.badge}>{pending.length}</span>}
          </h3>

          {loading ? (
            <div className={styles.loading}>
              <Spinner />
            </div>
          ) : pending.length === 0 ? (
            <p className={styles.emptyLine}>Nenhum pedido esperando decisão.</p>
          ) : (
            <ul className={styles.list}>
              {pending.map((item) => (
                <li key={item.id} className={styles.item}>
                  <div className={styles.itemBody}>
                    <span className={styles.itemName}>
                      {item.target_name} · {verificationKindLabel(item.kind)}
                    </span>
                    <span className={styles.itemMeta}>
                      pedido por @{item.requested_by_username} em {formatDateTimeBR(item.requested_at, SHORT_DATE_TIME)}
                    </span>
                    <span className={styles.itemCnpj}>{evidenceLabel(item)}</span>
                  </div>

                  <div className={styles.itemActions}>
                    <textarea
                      className={styles.noteInput}
                      placeholder="Motivo (obrigatório) — ex.: conferido na base pública em 29/11"
                      value={noteFor(item.id)}
                      onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                      aria-label={`Motivo da decisão para ${item.target_name}`}
                      maxLength={500}
                    />
                    <div className={styles.buttonRow}>
                      <Button size="small" variant="primary" onClick={() => decide(item.id, "approved")} disabled={actingId === item.id}>
                        Conceder
                      </Button>
                      <Button size="small" onClick={() => decide(item.id, "rejected")} disabled={actingId === item.id}>
                        Recusar
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---- Selos concedidos ---- */}
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>Selos concedidos</h3>

          {approved.length === 0 ? (
            <p className={styles.emptyLine}>Nenhum selo concedido.</p>
          ) : (
            <ul className={styles.list}>
              {approved.map((item) => (
                <li key={item.id} className={`${styles.item} ${styles.itemApproved}`}>
                  <div className={styles.itemBody}>
                    <span className={styles.itemName}>
                      {item.target_name} · {verificationKindLabel(item.kind)}
                    </span>
                    <span className={styles.itemMeta}>
                      {/* `reviewed_by` nulo é a conferência automática do
                          domínio: dizer "conferido por @" com o nome vazio
                          pareceria dado faltando, não um caminho diferente. */}
                      {item.reviewed_by_username ? `conferido por @${item.reviewed_by_username}` : "conferido automaticamente"} em{" "}
                      {formatDateTimeBR(item.reviewed_at, SHORT_DATE_TIME)}
                      {item.expires_at && ` · vale até ${formatDateTimeBR(item.expires_at, SHORT_DATE_TIME)}`}
                    </span>
                    <span className={styles.itemCnpj}>{evidenceLabel(item)}</span>
                    {item.review_note && <p className={styles.itemNote}>{item.review_note}</p>}
                  </div>

                  <div className={styles.itemActions}>
                    <textarea
                      className={styles.noteInput}
                      placeholder="Motivo da revogação (obrigatório)"
                      value={noteFor(item.id)}
                      onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                      aria-label={`Motivo da revogação para ${item.target_name}`}
                      maxLength={500}
                    />
                    <div className={styles.buttonRow}>
                      <Button size="small" variant="danger" onClick={() => revoke(item.id)} disabled={actingId === item.id}>
                        Revogar
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </PageLayout.Content>
    </PageLayout>
  );
}
