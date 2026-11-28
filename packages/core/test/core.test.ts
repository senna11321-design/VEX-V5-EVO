import { describe, expect, it } from "vitest";
import { coreVersion } from "../src/index.js";
import { migrateDocument } from "../src/migrations.js";

describe("headless core scaffold", () => {
  it("exports its package version without browser or host APIs", () => {
    expect(coreVersion).toBe("0.1.0");
  });

  it("accepts a current-version document without mutating it", () => {
    const document = { schemaVersion: 1, id: "sample" };

    expect(migrateDocument(document, 1)).toBe(document);
  });

  it("applies sequential migrations and rejects unsupported versions", () => {
    const migrated = migrateDocument(
      { schemaVersion: 1, label: "sample" },
      3,
      {
        1: (document) => ({ ...document, schemaVersion: 2 }),
        2: (document) => ({ ...document, schemaVersion: 3 }),
      },
    );

    expect(migrated.schemaVersion).toBe(3);
    expect(() => migrateDocument({ schemaVersion: 4 }, 3)).toThrow(
      /newer than supported/,
    );
    expect(() => migrateDocument({ schemaVersion: 1 }, 2)).toThrow(
      /no migration registered/,
    );
    expect(() =>
      migrateDocument({ schemaVersion: 1 }, 2, {
        1: (document) => ({ ...document, schemaVersion: 3 }),
      }),
    ).toThrow(/must produce 2/);
  });

  it("rejects documents without a supported schema version", () => {
    expect(() => migrateDocument({ id: "sample" }, 1)).toThrow(
      /with schemaVersion/,
    );
    expect(() =>
      migrateDocument({ schemaVersion: 0 }, 1),
    ).toThrow(/positive safe integer/);
  });
});
