import {
  JAM_PHASE,
  JAM_PHASE_LABELS,
  buildResultsPost,
  canEditWindows,
  canSubmitEntry,
  canVote,
  isFrozen,
  jamPhase,
  rankEntries,
  showsResults,
  validateJamWindows,
} from "@/lib/gameJam";

/**
 * Regras da game jam.
 *
 * O que este arquivo fixa — e que nenhum outro teste cobre, porque o model
 * depende de banco e de relógio:
 *
 *  - **a fase vem dos prazos**, inclusive o caso que engana: `results` é o
 *    "senão" das comparações, então um prazo inválido não pode derrubar a
 *    leitura nem virar `submissions` por acidente;
 *  - **cancelar vence tudo**: jam cancelada não aceita inscrição nem voto mesmo
 *    com prazo no futuro;
 *  - **prazos estritamente crescentes**, com 400 dizendo qual campo ajustar;
 *  - **empate divide a posição** no ranking, e o desempate é público.
 */

const WINDOWS = {
  submissions_open_at: "2026-03-01T12:00:00.000Z",
  submissions_close_at: "2026-03-08T12:00:00.000Z",
  voting_close_at: "2026-03-15T12:00:00.000Z",
};

describe("jamPhase", () => {
  test("antes da abertura é 'scheduled'", () => {
    expect(jamPhase(WINDOWS, "2026-02-28T12:00:00.000Z")).toBe(JAM_PHASE.scheduled);
  });

  test("abertura é o instante em que as inscrições passam a valer", () => {
    expect(jamPhase(WINDOWS, WINDOWS.submissions_open_at)).toBe(JAM_PHASE.submissions);
  });

  test("durante o prazo de inscrição é 'submissions'", () => {
    expect(jamPhase(WINDOWS, "2026-03-05T00:00:00.000Z")).toBe(JAM_PHASE.submissions);
  });

  test("fim das inscrições abre a votação, não o resultado", () => {
    expect(jamPhase(WINDOWS, WINDOWS.submissions_close_at)).toBe(JAM_PHASE.voting);
  });

  test("durante a votação é 'voting'", () => {
    expect(jamPhase(WINDOWS, "2026-03-10T00:00:00.000Z")).toBe(JAM_PHASE.voting);
  });

  test("fim da votação publica o resultado", () => {
    expect(jamPhase(WINDOWS, WINDOWS.voting_close_at)).toBe(JAM_PHASE.results);
  });

  test("cancelar vence os prazos, mesmo antes da abertura", () => {
    const cancelled = { ...WINDOWS, cancelled_at: "2026-02-01T00:00:00.000Z" };

    expect(jamPhase(cancelled, "2026-03-05T00:00:00.000Z")).toBe(JAM_PHASE.cancelled);
  });

  test("data inválida não estoura a leitura", () => {
    // Sem validação na escrita, um prazo nulo cairia numa comparação com NaN —
    // que é sempre false. O resultado é `results`; o importante é não lançar.
    expect(() => jamPhase({}, "2026-03-05T00:00:00.000Z")).not.toThrow();
    expect(jamPhase({}, "2026-03-05T00:00:00.000Z")).toBe(JAM_PHASE.results);
  });

  test("aceita Date e ISO no mesmo parâmetro", () => {
    expect(jamPhase(WINDOWS, new Date("2026-03-05T00:00:00.000Z"))).toBe(JAM_PHASE.submissions);
  });

  test("toda fase tem rótulo em português", () => {
    for (const phase of Object.values(JAM_PHASE)) {
      expect(JAM_PHASE_LABELS[phase]).toEqual(expect.any(String));
      expect(JAM_PHASE_LABELS[phase].length).toBeGreaterThan(0);
    }
  });
});

describe("o que se pode fazer em cada fase", () => {
  test("inscrever só durante as inscrições", () => {
    expect(canSubmitEntry(JAM_PHASE.scheduled)).toBe(false);
    expect(canSubmitEntry(JAM_PHASE.submissions)).toBe(true);
    expect(canSubmitEntry(JAM_PHASE.voting)).toBe(false);
    expect(canSubmitEntry(JAM_PHASE.results)).toBe(false);
    expect(canSubmitEntry(JAM_PHASE.cancelled)).toBe(false);
  });

  test("votar só durante a votação", () => {
    expect(canVote(JAM_PHASE.submissions)).toBe(false);
    expect(canVote(JAM_PHASE.voting)).toBe(true);
    expect(canVote(JAM_PHASE.results)).toBe(false);
    expect(canVote(JAM_PHASE.cancelled)).toBe(false);
  });

  test("a contagem de votos só aparece no resultado", () => {
    expect(showsResults(JAM_PHASE.voting)).toBe(false);
    expect(showsResults(JAM_PHASE.results)).toBe(true);
    // Jam cancelada não publica resultado: o ranking foi cancelado junto.
    expect(showsResults(JAM_PHASE.cancelled)).toBe(false);
  });

  test("prazos só mudam antes do fecho das inscrições", () => {
    expect(canEditWindows(JAM_PHASE.scheduled)).toBe(true);
    expect(canEditWindows(JAM_PHASE.submissions)).toBe(true);
    expect(canEditWindows(JAM_PHASE.voting)).toBe(false);
    expect(canEditWindows(JAM_PHASE.results)).toBe(false);
  });

  test("encerrada ou cancelada está congelada", () => {
    expect(isFrozen(JAM_PHASE.results)).toBe(true);
    expect(isFrozen(JAM_PHASE.cancelled)).toBe(true);
    expect(isFrozen(JAM_PHASE.submissions)).toBe(false);
  });
});

describe("validateJamWindows", () => {
  test("devolve os três prazos em ISO", () => {
    const windows = validateJamWindows({
      submissions_open_at: "2026-03-01T09:00:00-03:00",
      submissions_close_at: "2026-03-08T09:00:00-03:00",
      voting_close_at: "2026-03-15T09:00:00-03:00",
    });

    expect(windows).toEqual({
      submissions_open_at: "2026-03-01T12:00:00.000Z",
      submissions_close_at: "2026-03-08T12:00:00.000Z",
      voting_close_at: "2026-03-15T12:00:00.000Z",
    });
  });

  test("aceita Date, como o banco devolve", () => {
    const windows = validateJamWindows({
      submissions_open_at: new Date(WINDOWS.submissions_open_at),
      submissions_close_at: new Date(WINDOWS.submissions_close_at),
      voting_close_at: new Date(WINDOWS.voting_close_at),
    });

    expect(windows.submissions_open_at).toBe(WINDOWS.submissions_open_at);
  });

  test("recusa data ausente dizendo qual prazo é", () => {
    expect(() =>
      validateJamWindows({
        submissions_open_at: WINDOWS.submissions_open_at,
        submissions_close_at: WINDOWS.submissions_close_at,
      }),
    ).toThrow(/fim da votação/i);
  });

  test("recusa data inválida", () => {
    expect(() =>
      validateJamWindows({
        ...WINDOWS,
        submissions_close_at: "semana que vem",
      }),
    ).toThrow(/data válida para fim das inscrições/i);
  });

  test("fim das inscrições não pode ser antes da abertura", () => {
    expect(() =>
      validateJamWindows({
        ...WINDOWS,
        submissions_close_at: "2026-02-25T12:00:00.000Z",
      }),
    ).toThrow(/fim das inscrições precisa ser depois da abertura/i);
  });

  test("fim das inscrições igual à abertura é jam sem inscrição", () => {
    expect(() =>
      validateJamWindows({
        ...WINDOWS,
        submissions_close_at: WINDOWS.submissions_open_at,
      }),
    ).toThrow(/fim das inscrições precisa ser depois da abertura/i);
  });

  test("fim da votação não pode empatar com o fim das inscrições", () => {
    expect(() =>
      validateJamWindows({
        ...WINDOWS,
        voting_close_at: WINDOWS.submissions_close_at,
      }),
    ).toThrow(/fim da votação precisa ser depois do fim das inscrições/i);
  });
});

describe("rankEntries", () => {
  function entry(id, voteCount, submittedAt, name = id) {
    return { id, vote_count: voteCount, submitted_at: submittedAt, game_name: name };
  }

  test("lista vazia continua vazia", () => {
    expect(rankEntries([])).toEqual([]);
  });

  test("mais votos primeiro, posição 1-based", () => {
    const ranked = rankEntries([
      entry("a", 1, "2026-03-02T12:00:00.000Z"),
      entry("b", 5, "2026-03-03T12:00:00.000Z"),
      entry("c", 3, "2026-03-04T12:00:00.000Z"),
    ]);

    expect(ranked.map((item) => [item.id, item.position])).toEqual([
      ["b", 1],
      ["c", 2],
      ["a", 3],
    ]);
  });

  test("empate de votos divide a posição e o seguinte pula", () => {
    const ranked = rankEntries([
      entry("a", 3, "2026-03-05T12:00:00.000Z"),
      entry("b", 5, "2026-03-02T12:00:00.000Z"),
      entry("c", 3, "2026-03-03T12:00:00.000Z"),
      entry("d", 0, "2026-03-04T12:00:00.000Z"),
    ]);

    expect(ranked.map((item) => [item.id, item.position])).toEqual([
      ["b", 1],
      // Empate em 3 votos: quem inscreveu antes vem primeiro, mas as duas
      // entradas são 2º lugar.
      ["c", 2],
      ["a", 2],
      ["d", 4],
    ]);
  });

  test("quem inscreveu antes ganha o empate", () => {
    const ranked = rankEntries([entry("tarde", 2, "2026-03-06T12:00:00.000Z"), entry("cedo", 2, "2026-03-01T12:00:00.000Z")]);

    expect(ranked.map((item) => item.id)).toEqual(["cedo", "tarde"]);
  });

  test("mesmo instante e mesmos votos: ordem por nome, estável", () => {
    const ranked = rankEntries([entry("z", 1, "2026-03-01T12:00:00.000Z", "Zelda"), entry("a", 1, "2026-03-01T12:00:00.000Z", "Aurora")]);

    expect(ranked.map((item) => item.game_name)).toEqual(["Aurora", "Zelda"]);
  });

  test("não altera o array recebido", () => {
    const entries = [entry("a", 1, "2026-03-02T12:00:00.000Z"), entry("b", 2, "2026-03-03T12:00:00.000Z")];

    rankEntries(entries);

    expect(entries.map((item) => item.id)).toEqual(["a", "b"]);
  });

  test("entrada sem contagem conta como zero voto", () => {
    const ranked = rankEntries([
      { id: "a", game_name: "A" },
      { id: "b", vote_count: 1, game_name: "B" },
    ]);

    expect(ranked.map((item) => item.id)).toEqual(["b", "a"]);
  });
});

describe("buildResultsPost", () => {
  const JAM = {
    event_title: "Jam da Página",
    theme: "Uma cor só",
    slug: "jam-da-pagina",
  };

  function entry(id, name, voteCount, submittedAt) {
    return { id, game_name: name, vote_count: voteCount, submitted_at: submittedAt };
  }

  test("o pódio sai com medalha, posição e votos, e o rodapé conta a jam inteira", () => {
    const content = buildResultsPost({
      jam: JAM,
      entries: [
        entry("a", "Aurora", 5, "2026-03-02T12:00:00.000Z"),
        entry("b", "Brasil Quest", 2, "2026-03-03T12:00:00.000Z"),
        entry("c", "Café com Pixels", 1, "2026-03-04T12:00:00.000Z"),
      ],
    });

    expect(content).toBe(
      [
        'Resultado da game jam "Jam da Página" — tema: Uma cor só.',
        "",
        "🥇 1º — Aurora (5 votos)",
        "🥈 2º — Brasil Quest (2 votos)",
        "🥉 3º — Café com Pixels (1 voto)",
        "",
        "3 jogos inscritos · 8 votos registrados.",
        "Ranking completo em /game-jams/jam-da-pagina",
      ].join("\n"),
    );
  });

  test("empate divide a posição — e a medalha", () => {
    const content = buildResultsPost({
      jam: JAM,
      entries: [
        entry("a", "Aurora", 4, "2026-03-02T12:00:00.000Z"),
        entry("b", "Brasil Quest", 3, "2026-03-03T12:00:00.000Z"),
        entry("c", "Café com Pixels", 3, "2026-03-04T12:00:00.000Z"),
      ],
    });

    expect(content).toContain("🥈 2º — Brasil Quest (3 votos)");
    expect(content).toContain("🥈 2º — Café com Pixels (3 votos)");
    expect(content).not.toContain("🥉");
  });

  test("só as três primeiras posições entram, mas o rodapé conta todas", () => {
    const content = buildResultsPost({
      jam: JAM,
      entries: [
        entry("a", "Aurora", 4, "2026-03-02T12:00:00.000Z"),
        entry("b", "Brasil Quest", 3, "2026-03-03T12:00:00.000Z"),
        entry("c", "Café com Pixels", 2, "2026-03-04T12:00:00.000Z"),
        entry("d", "Dunas", 0, "2026-03-05T12:00:00.000Z"),
        entry("e", "Eco", 0, "2026-03-06T12:00:00.000Z"),
      ],
    });

    expect(content).not.toContain("Dunas");
    expect(content).not.toContain("Eco");
    expect(content).toContain("5 jogos inscritos · 9 votos registrados.");
  });

  test("jam de um jogo só fala no singular", () => {
    const content = buildResultsPost({
      jam: JAM,
      entries: [entry("a", "Aurora", 1, "2026-03-02T12:00:00.000Z")],
    });

    expect(content).toContain("🥇 1º — Aurora (1 voto)");
    expect(content).toContain("1 jogo inscrito · 1 voto registrado.");
    expect(content).not.toContain("votos registrados");
  });

  test("sem inscrição não há o que anunciar", () => {
    expect(() => buildResultsPost({ jam: JAM, entries: [] })).toThrow(/não tem jogos inscritos/i);
    expect(() => buildResultsPost({ jam: JAM })).toThrow(/não tem jogos inscritos/i);
  });

  test("sem slug não inventa link de ranking", () => {
    const content = buildResultsPost({
      jam: { theme: "Pixel art" },
      entries: [entry("a", "Aurora", 2, "2026-03-02T12:00:00.000Z")],
    });

    expect(content).not.toContain("Ranking completo");
    // O evento é o nome público da jam; faltando, o post não pode sair sem título.
    expect(content.startsWith('Resultado da game jam "Game jam"')).toBe(true);
  });
});
