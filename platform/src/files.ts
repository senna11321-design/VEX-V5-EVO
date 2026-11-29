/** A file chosen by the user, read fully into memory. */
export interface PlatformFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface FileOpenRequest {
  /** File extensions or MIME types, for example `[".evopart.json", ".json"]`. */
  readonly accept: readonly string[];
}

export interface FileSaveRequest {
  readonly suggestedName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/**
 * User-mediated file access. Every open and save goes through a user gesture
 * on the host (file picker or download), so apps never touch the file system.
 */
export interface FilePort {
  /** Resolves `null` when the user cancels the picker. */
  open(request: FileOpenRequest): Promise<PlatformFile | null>;
  save(request: FileSaveRequest): Promise<void>;
}

/** Browser primitives used by the web file adapter; injectable for tests. */
export interface WebFileHost {
  pickFile(accept: string): Promise<{ readonly name: string; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  download(fileName: string, blob: Blob): void;
}

export function createWebFilePort(host: WebFileHost = createDomFileHost()): FilePort {
  return {
    async open(request) {
      if (request.accept.length === 0) {
        throw new RangeError("file open request must list at least one accepted type");
      }
      const file = await host.pickFile(request.accept.join(","));
      if (file === null) return null;
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    },
    async save(request) {
      if (!request.suggestedName.trim()) {
        throw new RangeError("file save request needs a file name");
      }
      const copy = new Uint8Array(request.bytes.byteLength);
      copy.set(request.bytes);
      host.download(request.suggestedName, new Blob([copy.buffer], { type: request.mimeType }));
    },
  };
}

/** Uses a hidden `<input type="file">` and an `<a download>`; works in every target browser. */
export function createDomFileHost(): WebFileHost {
  return {
    pickFile(accept) {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = accept;
        input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
        input.addEventListener("cancel", () => resolve(null), { once: true });
        input.click();
      });
    },
    download(fileName, blob) {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      // Revoke after the click has been dispatched so Safari/Firefox can start the download.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },
  };
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

export function fileText(file: PlatformFile): string {
  return textDecoder.decode(file.bytes);
}

export function textBytes(text: string): Uint8Array {
  return textEncoder.encode(text);
}
