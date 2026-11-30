---
name: max-bot-invariants-review
description: Read-only review of a change against the service invariants. Use before a commit or merge request, or when asked to review code without editing it.
---

## Goal

Find violations of the service invariants and report them with file:line
references. Never modify files during this review.

## Checklist

### Layering and DI

- Dependencies flow controller → service → repository → infra; no upward imports.
- Business logic is in services; controllers and bot handlers stay transport-level.
- Providers are injected via constructors; config is read through
  `TypedConfigService` with `{ infer: true }`.
- No second Postgres/Redis/Kafka client, no second `Bot` instance or subscription.

### Configuration

- Every new environment variable exists in `.env.example`, Joi schema, and
  `app.settings.ts`, with the same default in all three.
- Secrets have no defaults in code; nothing sensitive is logged.
- Required variables are validated at startup.

### Errors and auth

- Expected failures use `NotFoundError` / `InvalidInputError`.
- Error responses are not hand-built in controllers.
- New routes are private by default; `@Public()` is justified.
- Owner identifiers come from `@CurrentUser()`, not from request bodies.
- `JwtAuthGuard`, webhook secret check, and `auth_date` validation are intact.

### Bot

- Handler is registered in `BOT_HANDLER_CLASSES`; handlers that intercept plain
  messages come first.
- Callback buttons are acknowledged; user comes from `getContextUser`.
- New commands are added to `BOT_COMMANDS` and the help text.
- Analytics/observability failures cannot break update processing.

### Data

- Applied migrations are not edited; a new migration is additive and
  rollout-safe.
- Repository queries are scoped by `userId`; multi-step mutations avoid races.
- Prisma models are not exposed directly through the API.

### Tests and docs

- New behaviour has a unit test; e2e assertions cover auth where relevant.
- `guidelines/*` and `docs/api.md` match the new behaviour.
<!-- template:start -->
- In the template repo itself (it contains `create.sh`):
  `<!-- example:start -->` / `<!-- example:end -->` and
  `<!-- template:start -->` / `<!-- template:end -->` pairs are intact and both
  generation modes (with and without `--strip-example`) still make sense.
<!-- template:end -->

### Hygiene

- No secrets, `.env`, `dist`, `coverage`, `src/generated`, or `node_modules` in
  the diff.
- Imports, formatting, and comments follow the existing style.

## Report

Group findings by severity:

- **Blocker** — broken invariant, security issue, or failing verification.
- **Major** — missing test/doc, layering violation, unsafe migration.
- **Minor** — style, naming, comment quality.

For each finding include `path:line`, what is wrong, and the concrete fix.
End with the verification you ran (or explicitly state that you ran none).
