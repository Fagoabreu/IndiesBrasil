import Link from "next/link";
import PropTypes from "prop-types";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@primer/octicons-react";

import HighlightCard from "@/components/HighlightCard/HighlightCard";
import { HIGHLIGHT_TYPES } from "@/lib/highlights";
import styles from "./HighlightCarousel.module.css";

/**
 * Folga, em px, para o que não é exatamente zero.
 *
 * `scrollLeft` é fracionário em telas com escala (125%, 150%) e `clientWidth`
 * é arredondado: comparar com 0 deixava a seta "anterior" habilitada no começo
 * da linha, e a "próxima" nunca desabilitava no fim.
 */
const EDGE_TOLERANCE = 8;

/**
 * Uma linha de destaques da home que rola na horizontal, com uma seta de cada
 * lado — o formato da vitrine do spawnd.gg.
 *
 * ## Por que a linha virou carrossel
 *
 * A seção nasceu como **grade de três colunas**: três cards de cada tipo cabiam
 * inteiros na tela e um controle de rolagem seria decorativo. Isso deixou de
 * valer quando a vitrine passou a ser o único lugar onde o visitante vê o
 * catálogo — com três itens, "Jogos" mostrava três jogos de um universo que tem
 * dezenas. Subir para 8 (`HIGHLIGHTS_PER_TYPE`) resolve o conteúdo, e aí a
 * grade de 8 cards empilharia três linhas de altura e empurraria o resto da
 * home para baixo; daí a linha rolável.
 *
 * ## As setas são medidas, não presumidas
 *
 * O controle só existe quando há o que rolar (`scrollWidth > clientWidth`).
 * Era a objeção ao carrossel antes: uma seta que não rola é affordance falsa.
 * A medição acontece depois da hidratação (`useEffect`), então no HTML do
 * servidor as setas não vão — e sem JavaScript a linha continua rolando por
 * toque, trackpad, roda horizontal e teclado no próprio `div` com `overflow-x`.
 *
 * ## Uma linha, um título, um "Ver todos"
 *
 * O cabeçalho da linha mora aqui, e não na página: é o que dá contexto às setas
 * ("Jogos: itens anteriores") e o que mantém o `h3` acima do `h4` do nome da
 * obra. A página continua dona do espaço **entre** as linhas — margem de um
 * componente para o vizinho é layout da página, não do componente.
 */
export default function HighlightCarousel({ type, heading, route, items, className = "" }) {
  const trackRef = useRef(null);
  // `overflowing` nasce `false` porque no servidor não há como medir: o HTML
  // sai sem as setas e elas aparecem depois, se a linha realmente transbordar.
  const [nav, setNav] = useState({ overflowing: false, canPrev: false, canNext: false });

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;

    const maxScroll = Math.round(track.scrollWidth - track.clientWidth);
    const offset = Math.round(track.scrollLeft);

    setNav((prev) => {
      const next = {
        overflowing: maxScroll > EDGE_TOLERANCE,
        canPrev: offset > EDGE_TOLERANCE,
        canNext: offset < maxScroll - EDGE_TOLERANCE,
      };

      // Identidade preservada quando nada mudou: um objeto novo a cada evento de
      // scroll re-renderizaria a linha inteira a cada quadro da animação.
      const same = prev.overflowing === next.overflowing && prev.canPrev === next.canPrev && prev.canNext === next.canNext;
      return same ? prev : next;
    });
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    measure();
    track.addEventListener("scroll", measure, { passive: true });

    // `ResizeObserver` cobre o que `resize` não vê: a fonte terminando de
    // carregar, a coluna do layout encolhendo, zoom do navegador. Sem ele, uma
    // linha que passou a transbordar depois da montagem ficava sem setas.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (observer) observer.observe(track);
    else window.addEventListener("resize", measure);

    return () => {
      track.removeEventListener("scroll", measure);
      if (observer) observer.disconnect();
      else window.removeEventListener("resize", measure);
    };
  }, [measure]);

  /**
   * Rola uma "página" de cards, alinhada ao começo de um card.
   *
   * Rolar `clientWidth` fixo cortaria card pela metade quando a largura da tela
   * não é múltipla da largura do card. A conta parte do primeiro card (todos têm
   * a mesma largura, por `flex-basis` no CSS) e o alvo é preso ao intervalo
   * válido, para o fim da linha não ficar com meia coluna de sobra.
   */
  const scrollByPage = useCallback((direction) => {
    const track = trackRef.current;
    if (!track) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // O `gap` entra no passo porque o alvo é o começo do próximo card, não o fim
    // do anterior.
    const gap = Number.parseFloat(window.getComputedStyle(track).columnGap) || 0;
    const cardWidth = track.firstElementChild ? track.firstElementChild.getBoundingClientRect().width + gap : 0;
    const step = cardWidth > 0 ? Math.max(1, Math.floor(track.clientWidth / cardWidth)) * cardWidth : track.clientWidth;

    const maxScroll = track.scrollWidth - track.clientWidth;
    const target = Math.min(Math.max(track.scrollLeft + direction * step, 0), maxScroll);

    track.scrollTo({ left: target, behavior: reducedMotion ? "auto" : "smooth" });
  }, []);

  const titleId = `highlights-${type}-title`;

  return (
    <div className={className || undefined}>
      <div className={styles.header}>
        {/* `h3` abaixo do `h2` da seção: é o que diz onde terminam os jogos e
            começam os jogos de mesa. O `id` dá nome acessível à faixa rolável,
            que sem ele seria uma `div` anônima com oito links dentro. */}
        <h3 id={titleId} className={styles.title}>
          {heading}
        </h3>

        <div className={styles.headerEnd}>
          {nav.overflowing && (
            <div className={styles.nav}>
              <button
                type="button"
                className={styles.navButton}
                onClick={() => scrollByPage(-1)}
                disabled={!nav.canPrev}
                aria-label={`${heading}: itens anteriores`}
              >
                <ChevronLeftIcon size={16} />
              </button>
              <button
                type="button"
                className={styles.navButton}
                onClick={() => scrollByPage(1)}
                disabled={!nav.canNext}
                aria-label={`${heading}: próximos itens`}
              >
                <ChevronRightIcon size={16} />
              </button>
            </div>
          )}

          <Link href={route} className={styles.link}>
            Ver todos →
          </Link>
        </div>
      </div>

      <div className={styles.track} ref={trackRef} role="group" aria-labelledby={titleId}>
        {items.map((item) => (
          <HighlightCard key={item.slug} item={item} className={styles.slide} />
        ))}
      </div>
    </div>
  );
}

HighlightCarousel.propTypes = {
  type: PropTypes.oneOf(HIGHLIGHT_TYPES).isRequired,
  heading: PropTypes.string.isRequired,
  route: PropTypes.string.isRequired,
  className: PropTypes.string,
  items: PropTypes.arrayOf(
    PropTypes.shape({
      type: PropTypes.oneOf(HIGHLIGHT_TYPES).isRequired,
      name: PropTypes.string.isRequired,
      slug: PropTypes.string.isRequired,
    }),
  ).isRequired,
};
