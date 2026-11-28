# ADR 0001: Technology stack

- Status: Accepted for the initial scaffold.
- Decision: Use a Rust workspace with Tauri as the planned desktop shell.

## Alternatives considered

| Option | Advantages | Risks |
|---|---|---|
| Rust and Tauri | Strong types, native core, cross-platform shell | Rust learning curve and native build complexity |
| TypeScript and Electron | Familiar web ecosystem | Large runtime; native physics/CAD integration is separate |
| C++ and Qt | Native desktop and CAD ecosystem support | Memory safety burden; build and dependency complexity |
| Godot | Integrated engine and renderer | UI/runtime may not suit a headless domain core |

## Rationale

Rust provides a suitable boundary for a headless core. Tauri supplies a cross-platform shell without making UI code the owner of simulation state.

No Tauri dependency is added in Step 0.

## Consequences

- Core crates must not depend on Tauri or UI libraries.
- Linux support remains CI-desired until packaging is tested.
- Native dependency licensing and platform packaging require later review.
