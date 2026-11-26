---
name: max-bot-add-http-endpoint
description: Add or change an HTTP endpoint in a MAX bot NestJS service. Use when implementing a controller, route, request/response DTO, or validation for /v1/*.
---

## Goal

Deliver the smallest complete HTTP vertical slice: route → DTO → controller →
service → repository (only if data access is new). `AGENTS.md` defines shared
layering, DI, error, test, and verification conventions.

## Workflow

1. Read `AGENTS.md`, `guidelines/architecture.md`, and `docs/api.md`. Inspect the
   closest existing module (`src/auth` or the example domain) before choosing
   paths, types, and response shapes.
2. State the contract: method, path, auth requirement, request DTO, response
   body, error cases, rate-limit action, and documentation impact. Ask for
   confirmation before an incompatible public-contract change.
3. Put the DTO in `src/<domain>/dto/` using `class-validator` and `class-transformer`
   (`@Type(() => Number)` for numeric inputs). Enforce length limits and
   optionality explicitly.
4. Keep the controller transport-only:

```ts
@Post('list')
@HttpCode(HttpStatus.OK)
list(@CurrentUser() user: AuthUser, @Body() dto: ListDto): Promise<Result> {
  return this.service.list(user.userId, dto.page ?? 1)
}
```

5. Put business rules in the service; throw `NotFoundError` / `InvalidInputError`
   from `src/common/errors/domain-errors.ts`. Do not build error JSON manually:
   `AllExceptionsFilter` produces the single format.
6. Take the owner id from `@CurrentUser()`, never from the request body. A new
   endpoint is private by default; add `@Public()` only with a documented reason.
7. If the endpoint needs a stricter bucket, add it in `app.settings.ts`
   (`rateLimit.routes` and `rateLimit.rules`) and document it in
   `guidelines/rate-limiting.md`.
8. Add a unit test for the service behaviour and an e2e assertion for auth
   (401 without a token) when the route is new.
9. Update `docs/api.md` for public contract changes and README if commands or
   configuration changed.
10. Run `make lint && make type-check && make test`; report the route, contract
    changes, commands run, and anything not verified.

## Boundaries

- Do not move business logic into controllers or call `PrismaService` from a
  controller; go through a service/repository.
- Do not create a second Postgres/Redis connection or a new HTTP framework.
- Do not remove or weaken the global `JwtAuthGuard`.
- Example-domain endpoints are a reference; follow their patterns, but do not
  make production code depend on the example data or repository.
