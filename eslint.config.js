import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

/** Host storage and file APIs must go through @evo/platform ports (see docs/ARCHITECTURE.md). */
const hostStorageMessage = "Use the StoragePort from @evo/platform instead of browser storage.";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/node_modules/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["apps/*/src/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "localStorage", message: hostStorageMessage },
        { name: "sessionStorage", message: hostStorageMessage },
        { name: "indexedDB", message: hostStorageMessage },
        { name: "showOpenFilePicker", message: "Use the FilePort from @evo/platform." },
        { name: "showSaveFilePicker", message: "Use the FilePort from @evo/platform." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "localStorage", message: hostStorageMessage },
        { object: "window", property: "sessionStorage", message: hostStorageMessage },
        { object: "window", property: "indexedDB", message: hostStorageMessage },
        { object: "URL", property: "createObjectURL", message: "Use the FilePort from @evo/platform to save files." },
      ],
    },
  },
  {
    // Simulation code must give bit-identical results on every CPU (cross-OS replay hash, docs/PHYSICS.md).
    // V8's transcendental Math functions differ between arm64 and x64, so use physics/det-math.ts instead.
    files: ["packages/core/src/physics/**/*.ts", "packages/core/src/game/**/*.ts", "packages/core/src/code/**/*.ts"],
    ignores: ["packages/core/src/physics/det-math.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "exp", "expm1", "log", "log1p", "log2", "log10", "pow", "cbrt"].map((property) => ({
          object: "Math",
          property,
          message: "Not cross-platform deterministic: use dsin/dcos/datan/datan2 from physics/det-math.ts (or exact + − × ÷ and Math.sqrt).",
        })),
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "BinaryExpression[operator='**']", message: "Not cross-platform deterministic (it is Math.pow): multiply instead." },
      ],
    },
  },
);
