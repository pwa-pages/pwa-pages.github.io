# QuorumGate architecture rules

- Keep files focused on a single responsibility.
- `app.ts` is the composition root. It must only initialize Fastify, wire dependencies, register routes and manage application lifecycle.
- Route handlers delegate business logic to dedicated services.
- Monitoring, diagnostics, configuration validation and upstream concurrency must remain separate modules.
- Generic gateway and verification code must not contain blockchain-specific logic or concrete blockchain handler type checks.
- Blockchain-specific behavior belongs in the corresponding blockchain library.
- Prefer existing modules over introducing duplicate implementations.
- When adding functionality, preserve established architectural boundaries.
- Aim for source files below 300 lines. Files exceeding 500 lines require explicit justification.
- Do not introduce unnecessary abstractions merely to reduce file length.
- Preserve verification semantics, security guarantees and public API compatibility during structural refactoring.
- Before completing a task, run linting and tests and review whether the changes respect these architectural rules.

## Code formatting and readability

- Prioritize human readability over compactness.
- Separate imports into Node.js built-ins, external dependencies, workspace libraries and local modules using blank lines.
- Use blank lines between logically distinct operations.
- Separate variable declarations from subsequent control flow where appropriate.
- Use braces for all control flow statements, including single-line conditions.
- Avoid nested ternary expressions.
- Prefer multiline formatting for complex expressions and function arguments.
- Add a blank line before return statements when preceded by other operations.
- Do not compress code to satisfy file-length limits. Extract cohesive responsibilities into separate modules instead.
- Enforce formatting conventions through ESLint and Prettier wherever possible.