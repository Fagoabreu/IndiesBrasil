import PropTypes from "prop-types";
import { VerifiedIcon } from "@primer/octicons-react";

import { verificationKindLabel } from "@/lib/verification";
import styles from "./VerificationBadge.module.css";

/**
 * Selo de verificação ao lado do nome do estúdio (ou, no futuro, do membro).
 *
 * Duas regras de apresentação:
 *
 * 1. **O rótulo é texto, não cor.** O selo tem `aria-label` textual — leitor de
 *    tela e daltonismo não distinguem "verde" de "cinza". Aqui o texto visível
 *    é opcional (`showLabel`), mas o alternativo acessível nunca é.
 * 2. **Identidade é texto, estado é chip.** Por isso o selo é um ícone inline
 *    na linha do nome, não uma quinta pílula na fileira de chips do card.
 *
 * O nome do selo vem de `lib/verification.js` ("CNPJ conferido", "Domínio
 * verificado") — nomear pelo que foi conferido é o que impede o selo de
 * significar "confiável", que ele não significa.
 */
export default function VerificationBadge({ kind = "cnpj", size = 14, showLabel = false }) {
  const label = verificationKindLabel(kind);

  // Tipo desconhecido é selo que não se sabe nomear: o certo é não desenhar.
  if (!label) return null;

  return (
    <span className={styles.seal} title={label}>
      <VerifiedIcon size={size} aria-hidden="true" className={styles.icon} />
      {showLabel ? <span className={styles.label}>{label}</span> : <span className={styles.srOnly}>{label}</span>}
    </span>
  );
}

VerificationBadge.propTypes = {
  kind: PropTypes.oneOf(["cnpj", "site_domain"]),
  size: PropTypes.number,
  showLabel: PropTypes.bool,
};
