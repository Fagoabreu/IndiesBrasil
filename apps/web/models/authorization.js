import { InternalServerError } from "@/infra/errors.js";
import { serializeContact } from "@/lib/contactTypes";

const availableFeatures = new Set([
  //USER
  "create:user",
  "read:user",
  "read:user:self",
  "update:user",
  "update:user:others",

  //SESSION
  "create:session",
  "read:session",

  //ACTIVATION_TOKEN,
  "read:activation_token",

  //MIGRATION
  "read:migration",
  "create:migration",

  //STATUS
  "read:status",
  "read:status:all",

  //ADMIN
  "read:admin",

  //POST
  "create:post",
  "read:post",
  "read:post:all",
  "update:post",

  //contact_type,
  "read:contact_type",
  "read:contact_type:all",

  //comment
  "read:comment",
  "read:comment:all",

  //like
  "read:like",

  //tag
  "read:tag:all",
  "count:tag:all",

  //tool
  "read:tool",
  "read:tool:all",

  //profession
  "read:profession:all",
  "read:profession",
  "create:profession_suggestion",

  //profile
  "read:profile",
  "read:profile_contact",
  "read:profile_contact:all",
  "read:profile_formacoes",
  "read:profile_formacoes:all",
  "read:profile_history",
  "read:profile_history:all",
  "read:profile_role",
  "read:profile_role:all",
  "read:profile_tool",
  "read:profile_tool:all",

  //follow user
  "read:user_follow",

  //server status
  "read:summary",

  //notification
  "read:user_notifications",
  "read:user_notifications:all",
  "read:post_notifications",
  "read:post_notifications:all",
  "read:org_notifications",
  "read:org_notifications:all",

  //event / calendar
  "read:event",
  "read:event:all",
  "create:event",
  "update:event",
  "delete:event",
  "create:event:rsvp",
  "create:event:invitation",

  //studio / organization
  "read:studio",
  "read:studio:all",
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

  //game
  "read:game",
  "read:game:all",
  "create:game",
  "update:game",
  "delete:game",
  "create:game:follow",
  "read:game:follow",
  "create:game:review",
  "update:game:review",
  "create:game:like",
  "create:game:comment",

  //game genre (catálogo) e tags
  "read:game_genre",
  "read:game_genre:all",
  "create:game_genre_suggestion",
  "create:game_tag",

  //game jam
  "read:game_jam",
  "read:game_jam:all",
  "create:game_jam",
  "update:game_jam",
  "create:game_jam:entry",
  "create:game_jam:vote",

  //arquivos de jogo (builds)
  "read:game_build",
  "create:game_build",
  "delete:game_build",

  //boardgame
  "read:boardgame",
  "read:boardgame:all",
  "create:boardgame",
  "update:boardgame",
  "delete:boardgame",
  "create:boardgame:follow",
  "read:boardgame:follow",
  "create:boardgame:review",
  "update:boardgame:review",
  "create:boardgame:like",
  "create:boardgame:comment",

  //book
  "read:book",
  "read:book:all",
  "create:book",
  "update:book",
  "delete:book",
  "create:book:follow",
  "read:book:follow",
  "create:book:like",
  "create:book:comment",
  "create:book:review",
  "update:book:review",

  //asset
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

  //service (serviços prestados)
  "read:service",
  "read:service:all",
  "create:service_suggestion",

  //course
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

  //news
  "create:news",
  "read:news",
  "read:news:all",
  "update:news",
  "delete:news",
  "create:news:rating",
  "create:news:factcheck",
  "create:news:comment",

  //report (denúncias)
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
  "read:meeting",
  "read:meeting:all",
  "create:meeting",
  "update:meeting",
  "delete:meeting",

  //testimonial (depoimentos)
  "create:testimonial",
  "read:testimonial",

  //message (mensagens diretas entre membros e estúdios)
  "read:message",
  "create:message",

  //content-review (analises)
  "read:content_review",
  "read:content_review:all",
  "create:content_review",
  "update:content_review",
  "delete:content_review",
]);

function can(user, feature, resource) {
  validateUser(user);
  validateFeature(feature);
  let authorized = false;
  if (user.features.includes(feature)) {
    authorized = true;
  }

  if (feature === "update:user" && resource) {
    authorized = false;
    if (user.id === resource.id || can(user, "update:user:others")) {
      authorized = true;
    }
  }
  return authorized;
}

function filterOutput(user, feature, resource) {
  validateUser(user);
  validateFeature(feature);
  validateResource(resource);
  if (feature === "read:user") {
    // `features` revela o nível de permissão do usuário (ex.: quem é admin).
    // Só o próprio usuário — ou um admin — enxerga essa lista.
    const isSelf = user.id === resource.id;
    return getUserResource(resource, isSelf || can(user, "read:admin"));
  }

  if (feature === "read:user:self") {
    if (user.id === resource.id)
      return {
        id: resource.id,
        username: resource.username,
        email: resource.email,
        cpf: resource.cpf,
        features: resource.features,
        created_at: resource.created_at,
        updated_at: resource.updated_at,
        followers_count: resource.followers_count,
        following_count: resource.following_count,
        posts_count: resource.posts_count,
        reputation: resource.reputation,
        resumo: resource.resumo,
        bio: resource.bio,
        visibility: resource.visibility,
        avatar_image: resource.avatar_image,
        background_image: resource.background_image,
      };
  }

  if (feature === "read:session") {
    if (user.id === resource.user_id)
      return {
        id: resource.id,
        user_id: resource.user_id,
        created_at: resource.created_at,
        updated_at: resource.updated_at,
        expires_at: resource.expires_at,
      };
  }

  if (feature === "read:activation_token") {
    return {
      id: resource.id,
      user_id: resource.user_id,
      created_at: resource.created_at,
      updated_at: resource.updated_at,
      expires_at: resource.expires_at,
      used_at: resource.used_at,
    };
  }

  if (feature === "read:migration") {
    return resource.map((migration) => {
      return {
        path: migration.path,
        name: migration.name,
        timestamp: migration.timestamp,
      };
    });
  }

  if (feature === "read:status") {
    const output = {
      updated_at: resource.updated_at,
      dependencies: {
        database: {
          max_connections: resource.dependencies.database.max_connections,
          opened_connections: resource.dependencies.database.opened_connections,
        },
      },
    };

    if (can(user, "read:status:all")) {
      output.dependencies.database.version = resource.dependencies.database.version;
    }

    return output;
  }

  if (feature === "read:post") {
    return getPostResource(resource);
  }

  if (feature === "read:post:all") {
    return resource.map((resourceItem) => {
      return getPostResource(resourceItem);
    });
  }

  if (feature === "read:contact_type") {
    return getContactTypeResource(resource);
  }

  if (feature === "read:contact_type:all") {
    return resource.map((resourceItem) => {
      return getContactTypeResource(resourceItem);
    });
  }

  if (feature === "read:comment") {
    return getCommentResource(resource);
  }

  if (feature === "read:comment:all") {
    return resource.map((resourceItem) => {
      return getCommentResource(resourceItem);
    });
  }

  if (feature === "read:like") {
    return {
      liked: resource.liked,
      action: resource.action,
    };
  }

  if (feature === "read:profession:all") {
    return resource.map((resourceItem) => {
      return getProfessionResource(resourceItem);
    });
  }

  if (feature === "read:profession") {
    return getProfessionResource(resource);
  }

  if (feature === "read:asset_category") {
    return getAssetCategoryResource(resource);
  }

  if (feature === "read:asset_category:all") {
    return resource.map((resourceItem) => {
      return getAssetCategoryResource(resourceItem);
    });
  }

  if (feature === "read:summary") {
    return {
      user_accounts: resource.user_accounts,
      new_user_accounts: resource.new_user_accounts,
      new_posts: resource.new_posts,
      previous_posts: resource.previous_posts,
      events: resource.events,
      previous_events: resource.previous_events,
      organizations: resource.organizations,
      new_organizations: resource.new_organizations,
      games: resource.games,
      new_games: resource.new_games,
      boardgames: resource.boardgames,
      new_boardgames: resource.new_boardgames,
      books: resource.books,
      new_books: resource.new_books,
      assets: resource.assets,
      new_assets: resource.new_assets,
      news: resource.news,
      new_news: resource.new_news,
      content_reviews: resource.content_reviews,
      new_content_reviews: resource.new_content_reviews,
      courses: resource.courses,
      new_courses: resource.new_courses,
      live_streams: resource.live_streams,
      streaming_studios: resource.streaming_studios,
    };
  }

  if (feature === "read:tag:all") {
    return resource.map((resourceItem) => {
      return getTagResource(resourceItem);
    });
  }

  if (feature === "count:tag:all") {
    return resource.map((resourceItem) => {
      return getTagCountResource(resourceItem);
    });
  }

  if (feature === "read:tool") {
    return getToolResource(resource);
  }

  if (feature === "read:tool:all") {
    return resource.map((respurceItem) => {
      return getToolResource(respurceItem);
    });
  }

  if (feature === "read:profile") {
    return getProfileResource(resource);
  }

  if (feature === "read:profile_contact") {
    return getProfileContactResource(resource);
  }

  if (feature === "read:profile_contact:all") {
    return resource.map((resourceItem) => {
      return getProfileContactResource(resourceItem);
    });
  }

  if (feature === "read:profile_history") {
    return getProfileHistoryResource(resource);
  }

  if (feature === "read:profile_history:all") {
    return resource.map((resourceItem) => {
      return getProfileHistoryResource(resourceItem);
    });
  }

  if (feature === "read:profile_formacoes") {
    return getProfileFormacoesResource(resource);
  }

  if (feature === "read:profile_formacoes:all") {
    return resource.map((resourceItem) => {
      return getProfileFormacoesResource(resourceItem);
    });
  }

  if (feature === "read:profile_role") {
    return getProfileRoleResource(resource);
  }

  if (feature === "read:profile_role:all") {
    return resource.map((resourceItem) => {
      return getProfileRoleResource(resourceItem);
    });
  }

  if (feature === "read:profile_tool") {
    return getProfileToolResource(resource);
  }

  if (feature === "read:profile_tool:all") {
    return resource.map((resourceItem) => {
      return getProfileToolResource(resourceItem);
    });
  }

  if (feature === "read:profile_images") {
    return getProfileImagesResource(resource);
  }

  if (feature === "read:profile_images:all") {
    return resource.map((resourceItem) => {
      return getProfileImagesResource(resourceItem);
    });
  }

  if (feature === "read:user_follow") {
    return {
      followed: resource.followed,
      action: resource.action,
    };
  }

  if (feature === "read:post_notifications") {
    return getPostNotificationsResource(resource);
  }

  if (feature === "read:post_notifications:all") {
    return resource.map((resourceItem) => {
      return getPostNotificationsResource(resourceItem);
    });
  }

  if (feature === "read:user_notifications") {
    return getUserNotificationsResource(resource);
  }

  if (feature === "read:user_notifications:all") {
    return resource.map((resourceItem) => {
      return getUserNotificationsResource(resourceItem);
    });
  }

  if (feature === "read:org_notifications") {
    return getOrgNotificationsResource(resource);
  }

  if (feature === "read:org_notifications:all") {
    return resource.map((resourceItem) => {
      return getOrgNotificationsResource(resourceItem);
    });
  }

  if (feature === "read:news") {
    return getNewsResource(resource);
  }

  if (feature === "read:news:all") {
    return resource.map((item) => getNewsResource(item));
  }

  if (feature === "create:news:rating") {
    return {
      id: resource.id,
      news_id: resource.news_id,
      rating: resource.rating,
    };
  }
}

function getUserResource(resource, showFeatures = true) {
  const userData = {
    id: resource.id,
    username: resource.username,
    features: resource.features,
    created_at: resource.created_at,
    updated_at: resource.updated_at,
    followers_count: resource.followers_count,
    following_count: resource.following_count,
    posts_count: resource.posts_count,
    reputation: resource.reputation,
    resumo: resource.resumo,
    bio: resource.bio,
    visibility: resource.visibility,
    avatar_image: resource.avatar_image,
    background_image: resource.background_image,
    is_following: resource.is_following,
  };

  if (!showFeatures) {
    delete userData.features;
  }

  return userData;
}

function getPostResource(resource) {
  return {
    id: resource.id,
    //Organization fileds
    organization_id: resource.organization_id,
    organization_slug: resource.organization_slug,
    organization_name: resource.organization_name,
    organization_logo_url: resource.organization_logo_url,
    //Event fields
    event_id: resource.event_id,
    event_title: resource.event_title,
    event_slug: resource.event_slug,
    //Post content
    content: resource.content,
    img: resource.img,
    created_at: resource.created_at,
    // Nula até a primeira edição; é o que o card usa para exibir "editado".
    edited_at: resource.edited_at,
    parent_post_id: resource.parent_post_id,
    embed: resource.embed,
    post_img_url: resource.post_img_url,
    //Autor content
    author_username: resource.author_username,
    author_avatar_image: resource.author_avatar_image,
    author_avatar_url: resource.author_avatar_url,
    //poll content
    poll_id: resource.poll_id,
    poll_question: resource.poll_question,
    poll_ended_at: resource.poll_ended_at,
    options: resource.options,
    user_vote: resource.user_vote,
    //
    likes_count: resource.likes_count,
    comments_count: resource.comments_count,
    liked_by_user: resource.liked_by_user,
    is_current_user: resource.is_current_user,
  };
}

function getCommentResource(resource) {
  return {
    id: resource.id,
    post_id: resource.post_id,
    game_id: resource.game_id,
    boardgame_id: resource.boardgame_id,
    book_id: resource.book_id,
    created_at: resource.created_at,
    content: resource.content,
    author_username: resource.author_username,
    author_avatar_image: resource.author_avatar_image,
    is_current_user: resource.is_current_user,
  };
}

function getContactTypeResource(resource) {
  return {
    id: resource.id,
    icon_key: resource.icon_key,
    icon_img: resource.icon_img,
  };
}

function getProfessionResource(resource) {
  return {
    name: resource.name,
    icon_img: resource.icon_img,
    // A tela de admin precisa destes três para editar e separar ativas de
    // desativadas; o seletor do perfil filtra por `is_active`.
    description: resource.description ?? null,
    group_key: resource.group_key,
    display_order: resource.display_order,
    is_active: resource.is_active,
    usage_count: resource.usage_count,
  };
}

function getTagResource(resource) {
  return {
    id: resource.name,
    name: resource.name,
    created_at: resource.created_at,
  };
}

function getTagCountResource(resource) {
  return {
    name: resource.name,
    usage_count: resource.usage_count,
  };
}

function getToolResource(resource) {
  return {
    id: resource.id,
    name: resource.name,
    icon_img: resource.icon_img,
  };
}

/**
 * Categoria de asset pronta para a tela de administração.
 *
 * `usage_count` entra porque é o número que decide entre desativar e excluir:
 * a exclusão é recusada quando há vínculo (ver `assetCategory.deleteCategory`),
 * e o admin precisa ver isso antes de tentar.
 */
function getAssetCategoryResource(resource) {
  return {
    id: resource.id,
    slug: resource.slug,
    name: resource.name,
    description: resource.description,
    group_key: resource.group_key,
    display_order: resource.display_order,
    is_active: resource.is_active,
    usage_count: resource.usage_count,
  };
}

function getProfileResource(resource) {
  return {
    user: getUserResource(resource.user, false),
    historico: resource.historico.map((historicoItem) => {
      return getProfileHistoryResource(historicoItem);
    }),
    formacoes: resource.formacoes.map((formacaoItem) => {
      return getProfileFormacoesResource(formacaoItem);
    }),
    tools: resource.tools.map((toolItem) => {
      return getProfileToolResource(toolItem);
    }),
    contacts: resource.contacts.map((contactItem) => {
      return getProfileContactResource(contactItem);
    }),
    roles: resource.roles.map((roleItem) => {
      return getProfileRoleResource(roleItem);
    }),
    studios: resource.studios.map((studioItem) => {
      return getProfileStudioResource(studioItem);
    }),
  };
}

function getProfileStudioResource(resource) {
  return {
    id: resource.id,
    slug: resource.slug,
    name: resource.name,
    logo_url: resource.logo_url,
  };
}

/**
 * Contato de perfil pronto para exibição.
 *
 * Ponto único de enriquecimento do contato de PERFIL: passa por
 * `serializeContact` para ganhar `url`/`display`/`label`. É idempotente, então
 * serve tanto para uma linha crua do banco (resposta de criação) quanto para
 * uma que já veio serializada de `findContactsByUserId` — e é o que impede as
 * telas de voltarem a decidir sozinhas como mostrar um contato.
 *
 * (O contato de ESTÚDIO tem o mesmo tratamento em
 * `organization.findContacts`, porque aquela rota não passa por aqui.)
 */
function getProfileContactResource(resource) {
  const contact = serializeContact(resource);
  return {
    id: contact.id,
    icon_img: contact.icon_img,
    icon_key: contact.icon_key,
    contact_type_id: contact.contact_type_id,
    contact_value: contact.contact_value,
    url: contact.url,
    display: contact.display,
    label: contact.label,
  };
}

function getProfileFormacoesResource(resource) {
  return {
    id: resource.id,
    ordem: resource.ordem,
    nome: resource.nome,
    init_date: resource.init_date,
    end_date: resource.end_date,
    instituicao: resource.instituicao,
  };
}

function getProfileHistoryResource(resource) {
  return {
    id: resource.id,
    ordem: resource.ordem,
    cargo: resource.cargo,
    init_date: resource.init_date,
    end_date: resource.end_date,
    company: resource.company,
    cidade: resource.cidade,
    estado: resource.estado,
    atribuicoes: resource.atribuicoes,
  };
}

function getProfileRoleResource(resource) {
  return {
    portfolio_role_name: resource.portfolio_role_name,
    experience: resource.experience,
    ordem: resource.ordem,
    icon_img: resource.icon_img,
  };
}

function getProfileToolResource(resource) {
  return {
    portfolio_tool_id: resource.portfolio_tool_id,
    experience: resource.experience,
    name: resource.name,
    icon_img: resource.icon_img,
  };
}

function getProfileImagesResource(resource) {
  return {
    avatar_image: resource.avatar_image,
    background_image: resource.background_image,
  };
}

function getUserNotificationsResource(resource) {
  return {
    user_id: resource.user_id,
    type: resource.type,
    source_user_id: resource.source_user_id,
    is_read: resource.is_read,
    created_at: resource.created_at,
    title: resource.title,
    message: resource.message,
    org_slug: resource.org_slug,
    studio_name: resource.studio_name,
    source_username: resource.source_username,
  };
}

function getNewsResource(resource) {
  return {
    id: resource.id,
    author_id: resource.author_id,
    author_username: resource.author_username,
    author_avatar_image: resource.author_avatar_image,
    author_avatar_url: resource.author_avatar_url || null,
    title: resource.title,
    summary: resource.summary,
    body: resource.body,
    img: resource.img,
    img_url: resource.img_url,
    source_url: resource.source_url,
    source_label: resource.source_label,
    created_at: resource.created_at,
    updated_at: resource.updated_at,
    avg_rating: Number(resource.avg_rating) || 0,
    rating_count: Number(resource.rating_count) || 0,
    factcheck_count: Number(resource.factcheck_count) || 0,
    fake_count: Number(resource.fake_count) || 0,
    comment_count: Number(resource.comment_count) || 0,
    user_rating: resource.user_rating || null,
    user_factcheck: resource.user_factcheck || null,
  };
}

function getPostNotificationsResource(resource) {
  return {
    user_id: resource.user_id,
    type: resource.type,
    source_user_id: resource.source_user_id,
    post_id: resource.post_id,
    is_read: resource.is_read,
    created_at: resource.created_at,
    title: resource.title,
    message: resource.message,
  };
}

function getOrgNotificationsResource(resource) {
  return {
    id: resource.id,
    org_id: resource.org_id,
    type: resource.type,
    source_user_id: resource.source_user_id,
    resource_type: resource.resource_type,
    resource_id: resource.resource_id,
    subject_title: resource.subject_title,
    is_read: resource.is_read,
    created_at: resource.created_at,
    org_name: resource.org_name,
    org_slug: resource.org_slug,
    org_logo_url: resource.org_logo_url,
    source_username: resource.source_username,
  };
}

function validateUser(user) {
  if (!user?.features) {
    throw new InternalServerError({
      cause: "É necessário fornecer `user` no model authorization.",
    });
  }
}

function validateFeature(feature) {
  if (!feature || !availableFeatures.has(feature)) {
    throw new InternalServerError({
      cause: "É necessário fornecer uma `feature` conhecida no model authorization.",
    });
  }
}

function validateResource(resource) {
  if (!resource) {
    throw new InternalServerError({
      cause: "É necessário fornecer um `resource` em `authorization.filterOutput`.",
    });
  }
}

/**
 * Usuário mínimo para leituras sem sessão.
 *
 * `filterOutput` exige um objeto de usuário com `features`, mas o SSR público
 * (`getServerSideProps`) e as rotas de OG não têm cookie de sessão. Sem
 * `features`, `can()` nega tudo — que é o comportamento desejado: este leitor
 * só serve para as whitelists de campo, nunca para autorizar uma escrita.
 *
 * Mantido aqui (e não duplicado em cada chamador) porque as três telas que
 * precisam dele — perfil, card de perfil e card de post — têm que enxergar
 * exatamente o mesmo recorte de dados.
 */
const anonymousReader = { id: null, features: [] };

const authorization = {
  can,
  filterOutput,
  anonymousReader,
};

export default authorization;
