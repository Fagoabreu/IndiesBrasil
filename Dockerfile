FROM node:lts-alpine3.23 AS base

FROM base AS deps

RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json* ./
COPY apps/desktop/package.json ./apps/desktop/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci

COPY . .
RUN npm run build

FROM base AS production
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_SHARP_PATH="/app/node_modules/sharp"

# Os cards de Open Graph (pages/api/og/**) são SVGs rasterizados com o sharp, e
# o rasterizador precisa de fontconfig + uma fonte instalada: o Alpine não traz
# nenhuma, e sem fonte o librsvg desenha o card inteiro SEM TEXTO. DejaVu é a
# família usada em `SVG_FONT_FAMILY` (lib/og-image.js).
RUN apk add --no-cache fontconfig font-dejavu

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=deps /app/apps/web/public ./apps/web/public
COPY --from=deps /app/infra/migrations ./infra/migrations

RUN mkdir -p apps/web/.next
RUN chown nextjs:nodejs apps/web/.next

COPY --from=deps /app/apps/web/next.config.js ./apps/web/
COPY --from=deps --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=deps --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static

USER nextjs
EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node","apps/web/server.js"]