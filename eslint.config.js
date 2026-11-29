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
);
