import { strFromU8, strToU8 } from "fflate";
import { validatePartDesign } from "./part.js";
import type { PartDesign } from "./types.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Encodes a validated editable part as a URL-fragment-safe, UTF-8 token. */
export function encodePartHandoffToken(design: PartDesign): string {
  validatePartDesign(design);
  const bytes = strToU8(JSON.stringify(design));
  let token = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    const value = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    token += alphabet[(value >> 18) & 63]!;
    token += alphabet[(value >> 12) & 63]!;
    if (b !== undefined) token += alphabet[(value >> 6) & 63]!;
    if (c !== undefined) token += alphabet[value & 63]!;
  }
  return token;
}

/** Decodes and validates a part received from a modeler handoff URL. */
export function decodePartHandoffToken(token: string): PartDesign {
  if (!/^[A-Za-z0-9_-]*$/.test(token) || token.length % 4 === 1) {
    throw new RangeError("part handoff token is not valid base64url");
  }
  const bytes: number[] = [];
  for (let index = 0; index < token.length; index += 4) {
    const chunk = token.slice(index, index + 4);
    const values = [...chunk].map((character) => alphabet.indexOf(character));
    if (values.some((value) => value < 0)) {
      throw new RangeError("part handoff token contains an invalid character");
    }
    const a = values[0]!;
    const b = values[1]!;
    const c = values[2];
    const d = values[3];
    bytes.push((a << 2) | (b >> 4));
    if (c !== undefined) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d !== undefined && c !== undefined) bytes.push(((c & 3) << 6) | d);
  }
  const parsed: unknown = JSON.parse(strFromU8(new Uint8Array(bytes)));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new RangeError("part handoff does not contain a part document");
  }
  const design = parsed as PartDesign;
  validatePartDesign(design);
  return design;
}
