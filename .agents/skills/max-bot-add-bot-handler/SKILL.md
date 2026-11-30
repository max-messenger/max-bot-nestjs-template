---
name: max-bot-add-bot-handler
description: Add or change a MAX bot handler in a NestJS service. Use when implementing a bot command, inline-button callback, FSM state, or keyboard.
---

## Goal

Add one bot behaviour end to end: handler → registration → user-facing text →
keyboard/state (if needed) → tests. `AGENTS.md` and `guidelines/bot.md` define
the invariants.

## Workflow

1. Read `AGENTS.md`, `guidelines/bot.md`, and `src/bot/bot.service.ts`. Inspect
   existing handlers in `src/bot/handlers/` and the registration order in
   `handlers/index.ts`.
2. Decide the trigger:
   - command → `bot.command('name', ...)`; regex form if arguments are optional;
   - inline button → `bot.action(/^prefix:action:(\\d+)$/, ...)`;
   - free text in a dialog → FSM handler on `message_created` that checks the
     state store first (see `guidelines/bot.md`).
3. Create the handler as an `@Injectable()` class implementing `Handler`
   (`src/bot/handlers/types.ts`) and register it in `BOT_HANDLER_CLASSES`.
   Handlers that intercept plain messages must be registered before command
   handlers.
4. Resolve the user with `getContextUser(ctx)`; never trust identifiers from the
   update payload for authorization. Share dependencies through a token provider
   instead of injecting domain services ad hoc.
5. Confirm callback buttons with `ackCallback(ctx)` before heavy work. Keep the
   current page/id in the callback payload so the bot stays stateless.
6. Handle expected errors: reply to the user with a short message and log the
   cause. Do not let exceptions escape into the SDK middleware chain.
7. Add the command to `BOT_COMMANDS` in `bot.service.ts` and to the help text
   (`help.handler.ts`), otherwise it will not appear in the MAX command menu.
8. Add a unit test via the bot testkit (`test/testkit/bot`, see
   `guidelines/testing.md`): register the handler on `FakeBot`, dispatch an
   update from `UpdateBuilder`, assert outgoing messages in `ClientSpy`.
   Mock the state store for dialog flows; test pure helpers directly.
9. Update `README.md` / `guidelines/bot.md` only if the user-facing contract
   changed. Run `make lint && make type-check && make test`.

## Boundaries

- Do not instantiate a second `Bot`, create another subscription, or start
  polling outside `BotService`.
- Do not put business rules in handlers; call the domain service.
- Do not log tokens, `init_data`, or full private message bodies.
<!-- example:start -->
- Keep the example handlers (`add`, `list`, `toggle`, `delete`, `page`)
  consistent with the todo domain: they are a working reference implementation,
  so leaving them half-broken breaks the whole bot.
<!-- example:end -->
