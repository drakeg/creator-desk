import { CoreError } from "../shared/contracts";
import type { ThumbnailFile } from "../shared/thumbnails";

/** Trust the file's first bytes, not its extension. */
export function thumbnailFile(name: string, bytes: Buffer): ThumbnailFile {
  const type = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "jpeg"
    : bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "png" : null;
  if (!type) throw new CoreError("INVALID_INPUT", `${name} is not a JPG or PNG image.`);
  return { name, bytes: bytes.length, dataUrl: `data:image/${type};base64,${bytes.toString("base64")}` };
}
