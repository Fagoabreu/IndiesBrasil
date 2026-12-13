/**
 * Ordenação das listagens de produto — o registro único.
 *
 * As quatro listagens (jogos, jogos de mesa, quadrinhos e assets) e as quatro
 * rotas de API (`/api/v1/games`, `/boardgames`, `/books`, `/assets`) recebem o
 * mesmo `?sort=`: `rating` (padrão) ou `recent`. A lista vive aqui para que o
 * seletor da tela e o parser da rota nunca discordem — a mesma escolha de
 * `lib/memberSort.js` e `lib/productFilters.js`.
 *
 * Só a **lista de chaves** mora aqui; o SQL de cada critério fica no `findAll`
 * de cada model, que é quem consulta o banco e sabe quais colunas existem.
 *
 * O padrão mudou de propósito: a leitura de sempre era `created_at` desc, mas o
 * catálogo deve destacar primeiro o que a comunidade avaliou melhor. `recent`
 * continua disponível para quem quer a leitura antiga.
 */

import { ValidationError } from "infra/errors.js";

/** Colunas ordenáveis. `rating` é o padrão. */
export const PRODUCT_SORT_FIELDS = ["rating", "recent"];

export const DEFAULT_PRODUCT_SORT = Object.freeze({ field: "rating" });

/**
 * Opções oferecidas no seletor da tela.
 *
 * O rótulo diz o critério inteiro numa frase só — o mesmo padrão de
 * `MEMBER_SORT_OPTIONS`: um seletor de campo + outro de direção ocuparia duas
 * linhas e obrigaria a pessoa a ler dois controles para entender a ordem atual.
 */
export const PRODUCT_SORT_OPTIONS = Object.freeze([
  { field: "rating", label: "Mais bem avaliados" },
  { field: "recent", label: "Mais recentes" },
]);

/** Valor do `<select>`: é o próprio campo. */
export function productSortValue(sort) {
  return sort?.field ?? DEFAULT_PRODUCT_SORT.field;
}

/** Verdadeiro quando o campo existe na lista. */
export function isProductSortField(field) {
  return PRODUCT_SORT_FIELDS.includes(field);
}

/**
 * Converte o parâmetro `?sort=` num campo válido, **sem lançar**.
 *
 * Devolve `null` para entrada ausente **ou** desconhecida — quem chama decide
 * entre cair no padrão (a tela) e recusar com 400 (a rota). Um `default`
 * silencioso na rota esconderia um erro de integração: `?sort=avaliacao` seria
 * servido como "mais bem avaliados" e ninguém notaria.
 */
export function parseProductSort(raw) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;

  const normalized = value.trim();
  return isProductSortField(normalized) ? { field: normalized } : null;
}

/**
 * Versão usada pelas rotas: ausente/vazio cai no padrão, valor desconhecido
 * responde **400** em vez de devolver o catálogo na ordem errada sem avisar.
 */
export function resolveProductSort(raw) {
  const value = Array.isArray(raw) ? raw[0] : raw;

  if (value === undefined || value === null) return DEFAULT_PRODUCT_SORT;
  if (typeof value === "string" && value.trim() === "") return DEFAULT_PRODUCT_SORT;

  const parsed = parseProductSort(value);
  if (!parsed) {
    throw new ValidationError({
      message: `Ordenação inválida: ${JSON.stringify(value)}.`,
      action: `Use sort=${PRODUCT_SORT_FIELDS.join("|")}.`,
    });
  }

  return parsed;
}
