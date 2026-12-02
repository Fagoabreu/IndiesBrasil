/**
 * Migration: selos de verificação (verifications)
 *
 * Guarda a **prova** de cada selo, não um booleano em `users`/`organizations`:
 * um booleano não diz quem concedeu, quando, com que base nem por quê — e é
 * exatamente isso que a moderação precisa quando alguém questiona o selo.
 *
 * ## Desenho
 *
 * - **Polimórfica** (`target_type` + `target_id`), no mesmo padrão de `reports`
 *   e `moderation_actions`. Aqui `target_id` é `uuid` porque os dois alvos
 *   possíveis (`users` e `organizations`) usam uuid; em `reports` ele é texto
 *   porque há alvos com chave própria.
 * - **`UNIQUE (target_type, target_id, kind)`**: uma verificação por tipo por
 *   alvo. Reprovar não cria linha nova — a linha é reaproveitada e o histórico
 *   de decisão vive em `reviewed_at`/`review_note`.
 * - **`expires_at`** existe para o selo de domínio (domínio muda de dono) e é
 *   usado também no selo de CNPJ: o tempo força uma reconferência periódica em
 *   vez de um "sim" gravado para sempre. Estado ativo é derivado na leitura
 *   (`status = 'approved' AND (expires_at IS NULL OR expires_at > now())`),
 *   nunca um booleano digitado à mão.
 * - **Nenhum documento aqui.** Se um dia entrar KYC, ele entra como referência
 *   de fornecedor (`provider`, `provider_ref`), nunca como arquivo — documento
 *   de identificação é dado de risco alto sob a LGPD.
 *
 * ## Órfãos
 *
 * `target_id` não tem FK (impossível em tabela polimórfica). A limpeza acontece
 * junto da exclusão do alvo: `models/organization.js` (estúdio) e
 * `models/user.js` (conta) apagam as linhas na mesma transação, como já fazem
 * com `reports`.
 *
 * ## Nomes dos selos
 *
 * `kind = 'cnpj'` aparece na tela como **"CNPJ conferido"**, nunca "empresa
 * verificada": o que foi conferido é o número contra a base pública, não a
 * titularidade. `kind = 'site_domain'` aparece como **"Domínio verificado"**.
 * Chamar os dois de "verificado" faria o selo significar "depende" — ver
 * `docs/verificacao-de-membros.md`.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE verifications (
      id           uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
      target_type  varchar(20)  NOT NULL,
      target_id    uuid         NOT NULL,
      kind         varchar(20)  NOT NULL,
      status       varchar(20)  NOT NULL DEFAULT 'pending',
      evidence     varchar(255) NOT NULL,
      requested_by uuid         REFERENCES users(id) ON DELETE SET NULL,
      requested_at timestamptz  NOT NULL DEFAULT now(),
      review_note  text,
      reviewed_by  uuid         REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at  timestamptz,
      expires_at   timestamptz,

      CONSTRAINT verifications_target_type_check CHECK (target_type IN ('user', 'organization')),
      CONSTRAINT verifications_kind_check        CHECK (kind IN ('cnpj', 'site_domain')),
      CONSTRAINT verifications_status_check      CHECK (status IN ('pending', 'approved', 'rejected', 'expired'))
    );

    CREATE UNIQUE INDEX verifications_one_per_target_kind
      ON verifications (target_type, target_id, kind);

    -- Fila do admin: pendentes por ordem de chegada.
    CREATE INDEX ON verifications (status, requested_at ASC);
  `);
};

exports.down = false;
