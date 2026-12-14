import { answersFromPicks } from "@/components/ContentRatingModal";
import { GAME_QUESTIONNAIRE, calculateGameRating } from "@/models/content-rating";

/**
 * Modal de classificação indicativa — escolha das opções.
 *
 * O modal guarda o **índice** da opção, e não o valor: o questionário de jogos
 * tem perguntas com duas opções no mesmo valor (`m_lootboxes`: "não há
 * lootboxes" e "lootboxes cosméticas gratuitas" são ambas `L`). Comparar pelo
 * valor acendia as duas opções ao mesmo tempo — o bug que estes testes travam.
 */

const LOOTBOX_QUESTION = {
  sections: [
    {
      id: "monetization",
      questions: [
        {
          id: "m_lootboxes",
          options: [
            { value: "L", label: "Não há lootboxes." },
            { value: "L", label: "Lootboxes apenas cosméticas e gratuitas." },
            { value: "18", label: "Lootboxes pagas que afetam a jogabilidade." },
          ],
        },
      ],
    },
  ],
};

describe("components/ContentRatingModal — escolhas", () => {
  test("cada índice vira o valor da sua própria opção, mesmo com valores repetidos", () => {
    expect(answersFromPicks(LOOTBOX_QUESTION, { m_lootboxes: 0 })).toEqual({ m_lootboxes: "L" });
    expect(answersFromPicks(LOOTBOX_QUESTION, { m_lootboxes: 1 })).toEqual({ m_lootboxes: "L" });
    expect(answersFromPicks(LOOTBOX_QUESTION, { m_lootboxes: 2 })).toEqual({ m_lootboxes: "18" });
  });

  test("a pergunta de lootboxes do questionário real continua classificando como L", () => {
    const question = GAME_QUESTIONNAIRE.sections.flatMap((section) => section.questions).find((item) => item.id === "m_lootboxes");
    // Duas opções respondem `L` (sem lootboxes / cosméticas gratuitas); escolher
    // a segunda não pode marcar a primeira junto.
    const [first, second] = question.options;

    expect(first.value).toBe(second.value);
    expect(answersFromPicks(GAME_QUESTIONNAIRE, { m_lootboxes: 1 }).m_lootboxes).toBe(second.value);
    expect(calculateGameRating(answersFromPicks(GAME_QUESTIONNAIRE, { m_lootboxes: 1 })).rating).toBe("L");
  });

  test("pergunta sem escolha fica fora das respostas", () => {
    expect(answersFromPicks(LOOTBOX_QUESTION, {})).toEqual({});
  });

  test("índice fora do intervalo é ignorado", () => {
    expect(answersFromPicks(LOOTBOX_QUESTION, { m_lootboxes: 99 })).toEqual({});
  });
});
