# VEX-V5-EVO

VEX-V5-EVO is an unofficial cross-platform desktop project for designing, testing, and competing with robots for VEX V5 Classroom Superkit systems.

## Project status

The repository is currently at architecture Step 0. It contains:

- A minimal Rust workspace
- A headless core crate
- Architecture and ADR documentation
- Data-format and coordinate conventions
- Windows, macOS, and Linux CI

No simulation, CAD, robot builder, game, scripting, or controller feature is implemented yet.

## Internal development rules

- Internal units are SI.
- Physics uses a fixed 240 Hz timestep.
- Rendering is independent of simulation timing.
- Physical values belong in versioned data files.
- All formats carry `schemaVersion`.
- Every feature requires tests.
- VEX rules and scores must come only from official manuals and official Q&A.

## Development

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-targets
