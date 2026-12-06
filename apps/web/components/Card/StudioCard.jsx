import Image from "next/image";
import Link from "next/link";
import PropTypes from "prop-types";
import { PeopleIcon } from "@primer/octicons-react";

import { compareServiceGroups } from "@/lib/serviceGroups";
import VerificationBadge from "@/components/Verification/VerificationBadge";
import cardStyles from "./cardBase.module.css";
import styles from "./StudioCard.module.css";

/**
 * Cartão de estúdio das listagens.
 *
 * Era markup inline de `pages/estudios/index.js`; virou componente quando
 * `/servicos` passou a desenhar o mesmo cartão. A regra do projeto é explícita:
 * o mesmo bloco de JSX em duas telas vira componente — a cópia divergiria no
 * primeiro ajuste de estilo, porque cada página é lida isoladamente.
 *
 * ## O banner volta como fundo, a marca continua sendo o herói
 *
 * Uma revisão anterior tirou o banner do cartão: sozinho, ele virava uma tira de
 * cor de 6,45:1 e a marca (a única coisa que identifica o estúdio) aparecia do
 * tamanho de um ícone. O banner fez falta — é ele que dá identidade à placa —,
 * então voltou *atrás* do logo, e não no lugar dele: o fundo da placa é o banner
 * (`object-fit: cover`, com um véu para o logo continuar legível) e a marca fica
 * por cima, inteira (`contain`, sem corte).
 *
 * Como o `studioLogo` é quadrado (preset `studioLogo`, 512px), `contain` mostra
 * tanto o logotipo fechado quanto a assinatura larga sem esticar nem cortar.
 * Sem banner enviado, a placa mantém o gradiente da marca.
 *
 * ## O rótulo diz a especialidade; os chips, o resto
 *
 * O rótulo acima do nome é o serviço principal — um cartão de diretório precisa
 * responder "quem é esse e para que serve" antes do nome completo. Os **demais**
 * serviços viram chips (até três) e o excedente vira `+N`. Por que os demais e
 * não todos: o principal já está no rótulo, e repeti-lo num chip seria dizer a
 * mesma coisa duas vezes no mesmo cartão.
 *
 * A ordem dos serviços vem de `lib/serviceGroups`, não do banco: `SERVICES_AGG`
 * ordena por `group_key` alfabético, então o primeiro item seria um serviço de
 * "arte-audio" mesmo num estúdio que só faz desenvolvimento.
 */
export default function StudioCard({ studio }) {
  const services = Array.isArray(studio.services) ? studio.services : [];
  const orderedServices = [...services].sort(
    (a, b) => compareServiceGroups(a.group_key, b.group_key) || String(a.name ?? "").localeCompare(String(b.name ?? ""), "pt-BR"),
  );
  const [mainService] = orderedServices;
  // O rótulo já mostra o principal; os chips trazem os DEMAIS serviços, até
  // três, e o excedente vira `+N`. `remainingServices` conta só o que os chips
  // não couberam (por isso o `- 1` do principal e o `- otherServices.length`).
  const otherServices = orderedServices.slice(1, 4);
  const remainingServices = orderedServices.length - 1 - otherServices.length;

  // `pitch` é o resumo curado pelo estúdio; `description` é o texto longo, usado
  // só quando não há pitch (o clamp de 3 linhas cuida do tamanho).
  const summary = studio.pitch || studio.description || "";

  // `COUNT(...)` chega do `pg` como string ("1"): comparar com o número 1 dava
  // "1 membros" no cartão. `Number()` normaliza antes do plural.
  const memberCount = Number(studio.member_count ?? 0);
  const followerCount = Number(studio.follower_count ?? 0);

  return (
    <li className={`${cardStyles.card} ${cardStyles.interactive}`}>
      <Link href={`/estudios/${studio.slug}`} className={styles.cardLink}>
        {/*
         * `alt=""` de propósito: o nome do estúdio está no mesmo link, logo
         * abaixo. Descrever a imagem repetiria o nome em voz alta duas vezes.
         */}
        <div className={styles.logoPlate}>
          {studio.banner_url && (
            <>
              <Image src={studio.banner_url} alt="" fill className={styles.plateBanner} sizes="(max-width: 640px) 100vw, 320px" />
              <span className={styles.plateScrim} aria-hidden="true" />
            </>
          )}
          {studio.logo_url ? (
            <Image src={studio.logo_url} alt="" fill className={styles.logoImg} sizes="(max-width: 640px) 100vw, 320px" />
          ) : (
            <span className={styles.logoInitials} aria-hidden="true">
              {studioInitials(studio.name)}
            </span>
          )}
        </div>

        <div className={styles.cardBody}>
          {mainService && <p className={styles.cardEyebrow}>{mainService.name}</p>}

          <h2 className={styles.studioName}>
            {studio.name}
            {studio.cnpj_verified && (
              <>
                {" "}
                <VerificationBadge kind="cnpj" />
              </>
            )}
            {studio.domain_verified && (
              <>
                {" "}
                <VerificationBadge kind="site_domain" />
              </>
            )}
          </h2>

          {summary && <p className={styles.studioPitch}>{summary}</p>}

          {otherServices.length > 0 && (
            <ul className={styles.serviceChips}>
              {otherServices.map((service) => (
                <li key={service.slug ?? service.name} className={cardStyles.chip}>
                  {service.name}
                </li>
              ))}
              {remainingServices > 0 && <li className={`${cardStyles.chip} ${cardStyles.chipNeutral}`}>+{remainingServices}</li>}
            </ul>
          )}

          <div className={styles.cardMeta}>
            <span className={styles.metaItem}>
              <PeopleIcon size={13} />
              {memberCount} {memberCount === 1 ? "membro" : "membros"}
            </span>
            {followerCount > 0 && (
              <span className={styles.metaItem}>
                {followerCount} {followerCount === 1 ? "seguidor" : "seguidores"}
              </span>
            )}
          </div>
        </div>
      </Link>
    </li>
  );
}

/**
 * Iniciais do estúdio, para quando não há logo enviado.
 *
 * Duas palavras no máximo ("Lumo Entertainment" → "LE") e uma letra quando o
 * nome é uma palavra só ("Paxsoft" → "P") — três iniciais em 48px viram ruído.
 */
function studioInitials(name) {
  const letters = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]);

  return letters.join("").toUpperCase() || "?";
}

StudioCard.propTypes = {
  studio: PropTypes.shape({
    slug: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    pitch: PropTypes.string,
    description: PropTypes.string,
    logo_url: PropTypes.string,
    banner_url: PropTypes.string,
    member_count: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    follower_count: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    cnpj_verified: PropTypes.bool,
    domain_verified: PropTypes.bool,
    services: PropTypes.arrayOf(
      PropTypes.shape({
        slug: PropTypes.string,
        name: PropTypes.string,
        group_key: PropTypes.string,
      }),
    ),
  }).isRequired,
};
