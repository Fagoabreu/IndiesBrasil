import {
  DEFAULT_PRODUCT_SORT,
  PRODUCT_SORT_FIELDS,
  PRODUCT_SORT_OPTIONS,
  isProductSortField,
  parseProductSort,
  productSortValue,
  resolveProductSort,
} from "@/lib/productSort";

/**
 * Ordenação das listagens de produto.
 *
 * Três garantias importam, e as três falhariam em silêncio:
 *
 * 1. **O padrão é "melhor avaliados".** Sem parâmetro, o catálogo destaca o que
 *    a comunidade avaliou melhor — e não a ordem de cadastro de antes.
 * 2. **O seletor e a API falam as mesmas chaves.** Uma opção na tela que a rota
 *    recusa vira 400 na cara do usuário; uma chave aceita pela API que a tela
 *    não oferece é funcionalidade que ninguém descobre.
 * 3. **`recent` continua existindo.** É a leitura antiga (`created_at` desc) e
 *    não pode sumir junto com a mudança de padrão.
 */
describe("lib/productSort.js", () => {
  test("o padrão é mais bem avaliados", () => {
    expect(DEFAULT_PRODUCT_SORT).toEqual({ field: "rating" });
  });

  test("toda opção do seletor é um campo válido", () => {
    expect(PRODUCT_SORT_OPTIONS.length).toBeGreaterThan(0);

    for (const option of PRODUCT_SORT_OPTIONS) {
      expect(PRODUCT_SORT_FIELDS).toContain(option.field);
      expect(typeof option.label).toBe("string");
      expect(option.label.length).toBeGreaterThan(0);
    }
  });

  test("o seletor oferece exatamente a leitura nova e a antiga", () => {
    expect(PRODUCT_SORT_OPTIONS.map((option) => option.field)).toEqual(["rating", "recent"]);
  });

  test("o valor do seletor é o próprio campo", () => {
    expect(productSortValue({ field: "recent" })).toBe("recent");
    expect(productSortValue(DEFAULT_PRODUCT_SORT)).toBe("rating");
    expect(productSortValue(undefined)).toBe("rating");
  });

  test("isProductSortField separa conhecido de desconhecido", () => {
    expect(isProductSortField("rating")).toBe(true);
    expect(isProductSortField("recent")).toBe(true);
    expect(isProductSortField("avaliacao")).toBe(false);
    expect(isProductSortField(undefined)).toBe(false);
  });

  describe("parseProductSort()", () => {
    test("aceita as chaves válidas", () => {
      expect(parseProductSort("rating")).toEqual({ field: "rating" });
      expect(parseProductSort("recent")).toEqual({ field: "recent" });
      expect(parseProductSort("  recent  ")).toEqual({ field: "recent" });
    });

    test("ausente devolve null — quem chama decide o padrão", () => {
      expect(parseProductSort(undefined)).toBeNull();
      expect(parseProductSort("")).toBeNull();
      expect(parseProductSort(["", ""])).toBeNull();
    });

    test("valor desconhecido devolve null, não o padrão", () => {
      // `?sort=avaliacao` caindo em "mais bem avaliados" faria o erro passar
      // como se a ordenação pedida tivesse sido aplicada.
      expect(parseProductSort("avaliacao")).toBeNull();
      expect(parseProductSort("created_at")).toBeNull();
      expect(parseProductSort(42)).toBeNull();
    });
  });

  describe("resolveProductSort() — a versão das rotas", () => {
    test("ausente ou vazio cai no padrão", () => {
      expect(resolveProductSort(undefined)).toEqual(DEFAULT_PRODUCT_SORT);
      expect(resolveProductSort("")).toEqual(DEFAULT_PRODUCT_SORT);
      expect(resolveProductSort("   ")).toEqual(DEFAULT_PRODUCT_SORT);
    });

    test("valor válido é devolvido", () => {
      expect(resolveProductSort("recent")).toEqual({ field: "recent" });
      expect(resolveProductSort("rating")).toEqual({ field: "rating" });
    });

    test("valor desconhecido responde 400, não o padrão", () => {
      let caught;
      try {
        resolveProductSort("avaliacao");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught.statusCode).toBe(400);
    });
  });
});
