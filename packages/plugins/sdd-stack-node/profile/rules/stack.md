---
kinds: [scaffold]
paths: ["package.json", "package-lock.json", "api/package.json", "web/package.json"]
on_request: true
---
The stack is one set of versions. The `uistack` gate (the whole workspace's lock file) and the `pinned` gate check
every point below.
1. One npm workspace: the root `package.json` names `api` and `web` as workspaces and holds the shared tools
   (TypeScript, dependency-cruiser, Prettier, CycloneDX); there is one `package-lock.json`, at the root. Every
   `package.json` has a `version` (the SBOM needs it) and exact versions only (no `^`, `~`, ranges or tags).
2. One back-end framework: NestJS (`@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `@nestjs/testing`,
   `@nestjs/passport`) in one version, installed once. Not part of this stack: another HTTP framework (Koa, hapi,
   Fastify on its own, AdonisJS, Feathers, LoopBack, Sails), an ORM or query builder (TypeORM, Prisma, Sequelize,
   MikroORM, Drizzle, Knex, Mongoose), Testcontainers.
3. A set that was current on 2026-12-06: Node.js 26 (LTS), npm 12, NestJS 12.6.3, @nestjs/passport 12.0.2, passport
   0.7.0, passport-jwt 4.0.1, jwks-rsa 4.1.0, pg 8.23.1, node-pg-migrate 9.0.1, reflect-metadata 0.2.2, rxjs 7.8.2,
   Vitest 5.1.2 with unplugin-swc 2.0.0 and @swc/core 1.16.30 (NestJS needs the decorator metadata SWC emits),
   supertest 7.3.2, TypeScript 6.0.3 (dependency-cruiser cannot read 7.0), dependency-cruiser 18.9.0, Prettier
   3.10.2, @cyclonedx/cyclonedx-npm 7.0.1. Move NestJS's packages together.
