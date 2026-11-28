# ADR 0003: CAD kernel

- Status: Proposed for Step 2 evaluation.
- Decision: Evaluate OpenCascade behind a narrow CAD adapter.

## Alternatives considered

| Option | Advantages | Risks |
|---|---|---|
| OpenCascade | Native CAD kernel with exchange formats | Binding, licensing, and packaging complexity |
| CadQuery | OpenCascade-based Python API | Runtime and cross-language integration |
| build123d | Modern Python API over OpenCascade | Runtime and maturity/distribution must be verified |

## Rationale

OpenCascade avoids a Python runtime in the core desktop stack and permits a kernel-specific adapter. Its final adoption requires a prototype covering parametric operations and STEP/STL/3MF output.

## Consequences

- No CAD dependency is added in Step 0.
- Native CAD types stay in the modeler/CAD boundary.
- Licensing and packaging must be reviewed before integration.
