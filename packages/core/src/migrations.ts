export type VersionedDocument = Readonly<Record<string, unknown>> & {
  readonly schemaVersion: number;
};

export type DocumentMigration = (
  document: VersionedDocument,
) => VersionedDocument;

export type MigrationTable = Readonly<Record<number, DocumentMigration>>;

/**
 * Applies sequential document migrations. Migration callbacks must be pure.
 * Each migration registered at version N must return schemaVersion N + 1.
 */
export function migrateDocument(
  input: unknown,
  currentVersion: number,
  migrations: MigrationTable = {},
): VersionedDocument {
  if (!Number.isSafeInteger(currentVersion) || currentVersion < 1) {
    throw new RangeError("currentVersion must be a positive safe integer");
  }
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    !("schemaVersion" in input)
  ) {
    throw new TypeError("document must be an object with schemaVersion");
  }

  let document = input as VersionedDocument;
  let version = document.schemaVersion;

  if (!Number.isSafeInteger(version) || version < 1) {
    throw new TypeError("schemaVersion must be a positive safe integer");
  }
  if (version > currentVersion) {
    throw new RangeError(
      `document schemaVersion ${version} is newer than supported version ${currentVersion}`,
    );
  }

  while (version < currentVersion) {
    const migration = migrations[version];
    if (migration === undefined) {
      throw new Error(`no migration registered from schemaVersion ${version}`);
    }

    const migrated = migration(document);
    if (
      typeof migrated !== "object" ||
      migrated === null ||
      Array.isArray(migrated) ||
      !Number.isSafeInteger(migrated.schemaVersion)
    ) {
      throw new TypeError(
        `migration from schemaVersion ${version} must return a versioned object`,
      );
    }
    if (migrated.schemaVersion !== version + 1) {
      throw new Error(
        `migration from schemaVersion ${version} must produce ${version + 1}`,
      );
    }
    document = migrated;
    version = migrated.schemaVersion;
  }

  return document;
}
