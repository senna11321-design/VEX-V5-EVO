# Data formats

## Common rules

All persisted JSON documents for parts, fasteners, robots, fields, games, and replays contain:

```json
{
  "schemaVersion": 1
}{
  "schemaVersion": 1,
  "id": "example.part",
  "name": "Example part",
  "dimensions_m": {
    "length": 0.1,
    "width": 0.02,
    "height": 0.01
  },
  "mass_kg": 0.05,
  "material": "aluminium"
}{
  "schemaVersion": 1,
  "id": "example.fastener",
  "kind": "screw",
  "dimensions_m": {
    "diameter": 0.003,
    "length": 0.01
  },
  "mass_kg": 0.001,
  "material": "steel"
}{
  "schemaVersion": 1,
  "id": "example.robot",
  "parts": [],
  "connections": [],
  "motors": []
}{
  "schemaVersion": 1,
  "id": "example.field",
  "dimensions_m": {
    "length": 3.6576,
    "width": 3.6576
  },
  "surfaces": [],
  "fixtures": []
}{
  "schemaVersion": 1,
  "id": "example.game",
  "rulesetVersion": "1",
  "fieldDefinitionId": "example.field",
  "objects": [],
  "scoringRules": [],
  "matchPhases": []
}{
  "schemaVersion": 1,
  "simulationVersion": "0.1.0",
  "fixedTimestep_s": 0.004166666666666667,
  "initialStateId": "example.robot",
  "inputs": []
}
