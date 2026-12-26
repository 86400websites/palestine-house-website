import type { Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/* Upload fixtures of the size and shape people really use (PL1-FIX-01). The
   70-byte images the journeys began with passed while every real file hung,
   because the server's format check only stalled at 1 KB and above. Made at
   run time, so no binary is committed. */

export type Upload = { name: string; mimeType: string; buffer: Buffer };
export type Shot = Upload & { width: number; height: number };

/* A photo-like picture encoded by the browser itself: a real JPEG or WebP. */
export async function browserImage(
  page: Page,
  name: string,
  type: "image/jpeg" | "image/webp",
  width: number,
  height: number,
): Promise<Shot> {
  const base64 = await page.evaluate(
    ([mime, w, h]) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d")!;
      const sky = g.createLinearGradient(0, 0, w, h);
      sky.addColorStop(0, "#1a6b4a");
      sky.addColorStop(1, "#f6f1e8");
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i += 1) {
        g.fillStyle = `hsl(${(i * 47) % 360} 45% ${30 + (i % 50)}%)`;
        g.fillRect((i * 131) % w, (i * 197) % h, 8 + (i % 60), 8 + (i % 40));
      }
      return c.toDataURL(mime, 0.9).split(",")[1];
    },
    [type, width, height] as const,
  );
  return { name, mimeType: type, buffer: Buffer.from(base64, "base64"), width, height };
}

/* A valid PNG of random pixels, which do not compress, so the file is about
   width × height × 3 bytes: the way to come close to a size limit. */
export function noisePng(name: string, width: number, height: number): Shot {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = randomBytes(height * (width * 3 + 1));
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { name, mimeType: "image/png", buffer, width, height };
}

/* Files of a given size that carry the right opening bytes. The server checks
   those, never the rest, so the rest is filler. */
export function padded(name: string, mimeType: string, start: Buffer, bytes: number): Upload {
  return { name, mimeType, buffer: Buffer.concat([start, randomBytes(bytes - start.length)]) };
}
export const PDF_START = Buffer.from("%PDF-1.4\n% ROBOT TEST (please ignore)\n");
export const ZIP_START = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
export const MP4_START = Buffer.from("\0\0\0\x18ftypmp42\0\0\0\0mp42isom", "latin1");
