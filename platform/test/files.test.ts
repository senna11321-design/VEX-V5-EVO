import { describe, expect, it } from "vitest";
import { createWebFilePort, fileText, textBytes, type WebFileHost } from "../src/index.js";

function fakeHost(picked: { name: string; text: string } | null) {
  const downloads: { name: string; blob: Blob }[] = [];
  const accepts: string[] = [];
  const host: WebFileHost = {
    async pickFile(accept) {
      accepts.push(accept);
      if (picked === null) return null;
      return { name: picked.name, arrayBuffer: async () => textBytes(picked.text).slice().buffer };
    },
    download(name, blob) {
      downloads.push({ name, blob });
    },
  };
  return { host, downloads, accepts };
}

describe("web file port", () => {
  it("opens a user-picked file as bytes and passes the accept list", async () => {
    const { host, accepts } = fakeHost({ name: "plate.evopart.json", text: '{"a":"側板"}' });
    const file = await createWebFilePort(host).open({ accept: [".evopart.json", ".json"] });
    expect(accepts).toEqual([".evopart.json,.json"]);
    expect(file?.name).toBe("plate.evopart.json");
    expect(fileText(file!)).toBe('{"a":"側板"}');
  });

  it("returns null when the picker is cancelled", async () => {
    const { host } = fakeHost(null);
    await expect(createWebFilePort(host).open({ accept: [".stl"] })).resolves.toBeNull();
  });

  it("saves bytes with the requested name and MIME type", async () => {
    const { host, downloads } = fakeHost(null);
    await createWebFilePort(host).save({ suggestedName: "plate.stl", mimeType: "model/stl", bytes: new Uint8Array([1, 2, 3]) });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.name).toBe("plate.stl");
    expect(downloads[0]!.blob.type).toBe("model/stl");
    expect([...new Uint8Array(await downloads[0]!.blob.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("rejects requests that would confuse the user", async () => {
    const port = createWebFilePort(fakeHost(null).host);
    await expect(port.open({ accept: [] })).rejects.toThrow(/accepted type/);
    await expect(port.save({ suggestedName: " ", mimeType: "text/plain", bytes: new Uint8Array() })).rejects.toThrow(/file name/);
  });
});
