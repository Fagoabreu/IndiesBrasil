import database from "infra/database.js";
import email from "infra/email.js";
import { ForbiddenError, NotFoundError, ValidationError } from "infra/errors.js";
import webserver from "infra/webserver.js";
import user from "./user.js";
import authorization from "./authorization.js";
import activationEmailTemplate from "@/lib/email/templates/activationEmail.js";
import resetPasswordEmailTemplate from "@/lib/email/templates/resetPasswordEmail.js";
import { EMAIL_FROM } from "@/lib/email/sender.js";
import { SITE_NAME } from "@/lib/seo";

const EXPIRATION_IN_MILLISECONDS = 60 * 60 * 1000; // 1 hora

/**
 * Finalidades de token. Os valores são os mesmos do `CHECK` da tabela
 * (`1790700000001_activation-token-purpose.js`) — sem esta separação, um e-mail
 * de ativação no inbox virava credencial de troca de senha (ver o cabeçalho
 * daquela migration).
 */
export const TOKEN_PURPOSE = {
  ACTIVATION: "activation",
  RESET: "reset",
};

async function findOneValidById(tokenId) {
  const activationTokenObject = await runSelectQuery(tokenId);
  return activationTokenObject;

  async function runSelectQuery(tokenId) {
    const results = await database.query({
      text: `
        SELECT
          *
        FROM
          user_activation_tokens
        WHERE
          id = $1
          and expires_at > NOW()
          and used_at IS NULL
        LIMIT 1
        `,
      values: [tokenId],
    });

    if (results.rowCount === 0) {
      throw new NotFoundError({
        message: "O token de ativação utilizado não foi encontrado no sistema ou expirou.",
        action: "Faça um novo cadastro.",
      });
    }
    return results.rows[0];
  }
}

async function markTokenAsUsed(tokenId) {
  const activationTokenObject = await runUpdateQuery(tokenId);
  return activationTokenObject;

  async function runUpdateQuery(tokenId) {
    const results = await database.query({
      text: `
        update user_activation_tokens
        set
          used_at = timezone('utc', NOW()),
          updated_at = timezone('utc', NOW())
        WHERE
          id = $1
          and expires_at > NOW()
          and used_at IS NULL
        RETURNING
          *
        `,
      values: [tokenId],
    });

    if (results.rowCount === 0) {
      throw new NotFoundError({
        message: "O token de ativação utilizado não foi encontrado no sistema ou expirou.",
        action: "Faça um novo cadastro.",
      });
    }
    return results.rows[0];
  }
}

/**
 * Emite um token de vida curta para o usuário.
 *
 * `purpose` diz para que ele serve, e a finalidade é conferida no consumo
 * (`changePasswordByToken` exige `reset`): sem isso, o token de ativação — que
 * fica guardado no e-mail — serviria para trocar a senha.
 *
 * O padrão continua `activation` para não mudar quem já chamava esta função
 * esperando token de cadastro.
 *
 * ## A janela é medida em UM relógio só
 *
 * `created_at`/`expires_at` são calculados pelo **banco** (`now()`), não pelo
 * Node. Antes o `created_at` vinha do relógio do processo e a validação
 * (`expires_at > NOW()`) do relógio do banco — duas fontes medindo a mesma
 * janela. Com qualquer diferença de relógio entre o processo e o Postgres
 * (o ambiente local chega a ~5,5 s), a vida útil do token saía errada: um token
 * podia nascer praticamente vencido, ou durar mais que a hora prevista.
 *
 * A **duração** continua vindo de `EXPIRATION_IN_MILLISECONDS` (a constante que
 * os testes usam como referência); o que o banco decide é a **hora**.
 */
async function create(userId, purpose = TOKEN_PURPOSE.ACTIVATION) {
  const expiresInSeconds = EXPIRATION_IN_MILLISECONDS / 1000;

  const newToken = await runInsertQuery(userId, expiresInSeconds, purpose);
  return newToken;

  async function runInsertQuery(userId, expiresInSeconds, purpose) {
    const results = await database.query({
      text: `
        INSERT INTO
          user_activation_tokens (user_id, expires_at, created_at, purpose)
        VALUES
          ($1, now() + make_interval(secs => $2), now(), $3)
        RETURNING
          *
      `,
      values: [userId, expiresInSeconds, purpose],
    });

    return results.rows[0];
  }
}

async function activateUserByUserId(userId) {
  const userToActivate = await user.findOneById(userId);

  if (!authorization.can(userToActivate, "read:activation_token")) {
    throw new ForbiddenError({
      message: "Você não pode mais utilizar tokens de ativação.",
      action: "Entre em contato com o suporte.",
    });
  }

  const activatedUser = await user.setFeatures(userId, [
    //session permissions
    "create:session",
    "read:session",
    //post permissions
    "read:post",
    "create:post",
    "update:post",
    //User permissions
    "read:user",
    "update:user",
    //Event permissions
    "read:event",
    "create:event",
    "update:event",
    //studio permissions
    "read:studio",
    "create:studio",
    "update:studio",
    "delete:studio",
    "read:studio:member",
    "create:studio:member",
    "delete:studio:member",
    "read:studio:invitation",
    "create:studio:invitation",
    "read:studio:follow",
    "create:studio:follow",
    //game permissions
    "read:game",
    "read:game:all",
    "create:game",
    "update:game",
    "delete:game",
    "create:game:follow",
    "read:game:follow",
    "create:game:review",
    "update:game:review",
    //game jam permissions
    "read:game_jam",
    "read:game_jam:all",
    "create:game_jam",
    "update:game_jam",
    "create:game_jam:entry",
    "create:game_jam:vote",
    // arquivos de jogo (builds): publicar e remover binário do jogo
    "read:game_build",
    "create:game_build",
    "delete:game_build",
    //boardgame permissions
    "read:boardgame",
    "read:boardgame:all",
    "create:boardgame",
    "update:boardgame",
    "delete:boardgame",
    "create:boardgame:follow",
    "read:boardgame:follow",
    "create:boardgame:review",
    "update:boardgame:review",
    //book permissions
    "read:book",
    "read:book:all",
    "create:book",
    "update:book",
    "delete:book",
    "create:book:review",
    "update:book:review",
    "create:book:follow",
    "read:book:follow",
    //course permissions
    "read:course",
    "create:course",
    "update:course",
    "delete:course",
    "read:course:lesson",
    "create:course:lesson",
    "update:course:lesson",
    "delete:course:lesson",
    "create:course:rating",
    "read:course:rating",
    "create:course:progress",
    "read:course:progress",
    "read:course:comment",
    "create:course:comment",
    "update:course:comment",
    "delete:course:comment",
    "create:course:enrollment",
    "read:course:enrollment",
    //news permissions
    "read:news",
    "read:news:all",
    "create:news",
    "update:news",
    "delete:news",
    "create:news:rating",
    "create:news:factcheck",
    "create:news:comment",
    //report permissions
    "create:report",
    //store (loja)
    "read:store",
    "create:store:product",
    "update:store:product",
    "delete:store:product",
    "create:store:order",
    "read:store:order",
    "update:store:order",
    //address (caderno de endereços)
    "create:address",
    "read:address",
    "update:address",
    "delete:address",
    //meeting (webconferência)
    "read:meeting:all",
    "read:meeting",
    "create:meeting",
    "update:meeting",
    "delete:meeting",
    //testimonial (depoimentos)
    "create:testimonial",
    "read:testimonial",
    //message (mensagens diretas entre membros e estúdios)
    "read:message",
    "create:message",
    //game/boardgame/book likes & comments (interações)
    "create:game:like",
    "create:game:comment",
    "create:boardgame:like",
    "create:boardgame:comment",
    "create:book:like",
    "create:book:comment",
    //asset permissions
    "read:asset",
    "read:asset:all",
    "create:asset",
    "update:asset",
    "delete:asset",
    "read:asset_category",
    "read:asset_category:all",
    "create:asset:like",
    "create:asset:comment",
    "create:asset:review",
    "update:asset:review",
    //service permissions
    "read:service",
    "read:service:all",
    "create:service_suggestion",
    "create:profession_suggestion",
    //game genre (catálogo de gêneros) e tags de jogo
    "read:game_genre",
    "read:game_genre:all",
    "create:game_genre_suggestion",
    "create:game_tag",
    //content-review (analises)
    "read:content_review",
    "read:content_review:all",
    "create:content_review",
    "update:content_review",
    "delete:content_review",
  ]);
  return activatedUser;
}

async function changePasswordByToken(tokenId, password) {
  if (!password || password.length < 6 || !tokenId) {
    throw new ValidationError({ cause: "Token ou senha inválida." });
  }

  const tokenData = await activation.findOneValidById(tokenId);

  // A finalidade é conferida **antes** de tudo: um token de ativação (o que
  // chega por e-mail ao se cadastrar) não pode trocar senha. Sem esta checagem,
  // quem tivesse acesso ao e-mail de ativação — que fica no inbox, que pode ter
  // sido encaminhado — redefinia a senha sem passar pelo fluxo de reset.
  if (tokenData.purpose !== TOKEN_PURPOSE.RESET) {
    throw new ValidationError({
      message: "Este token não serve para redefinir senha.",
      action: "Solicite a redefinição de senha novamente.",
    });
  }

  const usertoPatch = await user.findOneById(tokenData.user_id);
  if (!authorization.can(usertoPatch, "read:activation_token") && !authorization.can(usertoPatch, "create:session")) {
    throw new ForbiddenError({
      message: "Você não pode mudar a senha.",
      action: "Entre em contato com o suporte.",
    });
  }
  // Sem `exceptSessionId`: o fluxo de reset chega deslogado, então TODAS as
  // sessões caem — e é esse o ponto. Quem invadiu a conta perde o acesso no
  // instante em que a senha é redefinida, em vez de continuar dentro dela com a
  // sessão antiga por até 30 dias (ver `models/session.js`).
  await user.update(usertoPatch.username, { password });
  const usedActivationToken = await activation.markTokenAsUsed(tokenId);
  return usedActivationToken;
}

async function sendEmailToUser(user, activationToken) {
  const activationLink = `${webserver.origin}/cadastro/ativar/${activationToken.id}`;

  const { html, text } = activationEmailTemplate({
    username: user.username,
    activationLink,
  });

  await email.send({
    from: EMAIL_FROM,
    to: user.email,
    subject: `Ative seu cadastro no ${SITE_NAME}`,
    html,
    text,
  });
}

async function sendPasswordEmailToUser(user, activationToken) {
  const resetLink = `${webserver.origin}/cadastro/reset-password/${activationToken.id}`;

  const { html, text } = resetPasswordEmailTemplate({
    username: user.username,
    resetLink,
  });

  await email.send({
    from: EMAIL_FROM,
    to: user.email,
    subject: `Redefinição de senha — ${SITE_NAME}`,
    html,
    text,
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
    },
  });
}

const activation = {
  create,
  sendEmailToUser,
  sendPasswordEmailToUser,
  markTokenAsUsed,
  findOneValidById,
  activateUserByUserId,
  changePasswordByToken,
  EXPIRATION_IN_MILLISECONDS,
  TOKEN_PURPOSE,
};

export default activation;
