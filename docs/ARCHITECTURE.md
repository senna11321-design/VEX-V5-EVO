# Architecture

## Scope

This document records the initial architecture for the VEX-V5-EVO cross-platform desktop application. Step 0 establishes boundaries and a buildable scaffold only; it does not implement simulation, CAD, game rules, or robot behavior.

## Proposed stack

- **Language and workspace:** Rust workspace. Keep domain logic in small crates with explicit public interfaces.
- **Desktop shell:** Tauri, with a web-based UI shell. UI communicates with the core through typed commands/events; UI code does not own simulation state.
- **Simulation:** a headless core library, initially planned to use MuJoCo through a narrow adapter (see ADR 0002). The engine is not included in this scaffold.
- **CAD:** isolate CAD operations behind an adapter; OpenCascade is the initial candidate (see ADR 0003). No CAD dependency is included in this scaffold.
- **Configuration and assets:** versioned JSON documents for user-editable physical/game data; validate on load and migrate explicitly.

## Module boundaries

```text
┌──────────────────────────── Desktop application ───────────────────────────┐
│                                                                            │
│  UI shell ── typed commands/events ── Application/orchestration layer       │
│                                          │                                 │
│                          ┌───────────────┼────────────────┐                │
│                          ▼               ▼                ▼                │
│                     Builder         Game platform      Scripting/input    │
│                          │               │                │                │
│                          └───────────────┴──────┬─────────┘                │
│                                                 ▼                          │
│                                      Headless simulation core               │
│                                                 │                          │
│                                      Physics-engine adapter                 │
│                                                                            │
│  Standalone part modeler ── CAD adapter ── CAD kernel                      │
└────────────────────────────────────────────────────────────────────────────┘
