import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
// fontkit's Indic shaping code expects this reviewed generator runtime.
import "regenerator-runtime/runtime.js";
import { createHash } from "node:crypto";
import { PDFDocument, rgb } from "pdf-lib";
import type { PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { requireValue } from "../shared/errors.ts";

const fonts = [
  ["NotoSans-Regular.ttf", "b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5"],
  ["NotoSansDevanagari-Regular.ttf", "385e78e6359a9d88a0f243d53b1209d7548361ba2194e2b9ec779bcaa7e8949d"],
] as const;

export async function renderPdf(lines: string[], issuedAt: Date): Promise<Uint8Array> {
  requireValue(lines.length <= 2000 && lines.every(line => line.length <= 12000), 422, "DOCUMENT_LIMIT", "Document content exceeds the supported limits.");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle("PT Market — demo business document");
  pdf.setCreationDate(issuedAt);
  pdf.setModificationDate(issuedAt);
  const embedded: PDFFont[] = [];
  for (const [filename, expected] of fonts) {
    // Webpack replaces import.meta.url with the build machine's absolute source
    // path. Use the deployed project root for explicitly traced runtime assets.
    const bytes = await readFile(resolve(process.cwd(), "assets", "fonts", filename));
    requireValue(createHash("sha256").update(bytes).digest("hex") === expected, 503, "FONT_INTEGRITY", "Bundled font integrity check failed.");
    embedded.push(await pdf.embedFont(bytes, { subset: true }));
  }
  const sets = embedded.map(font => new Set(font.getCharacterSet()));
  let page = pdf.addPage([595, 842]);
  let y = 800;
  for (const source of lines) {
    // Runs preserve script shaping; wrap before drawing to avoid clipped specs.
    const runs = source.replace(/[\r\n\t]/g, " ").match(/[\u0900-\u097f]+|[^\u0900-\u097f]+/gu) ?? [""];
    let x = 40;
    for (const run of runs) {
      const index = /[\u0900-\u097f]/u.test(run) ? 1 : 0;
      const font = embedded[index];
      for (const character of run) requireValue(sets[index].has(character.codePointAt(0)!), 422, "UNSUPPORTED_GLYPH", "Document text contains an unsupported character.");
      for (const word of run.split(/(?<=\s)/u)) {
        // Bound unbroken strings too; do not silently truncate identifiers.
        const pieces: string[] = [];
        let piece = "";
        for (const character of word) {
          if (font.widthOfTextAtSize(piece + character, 10) > 510) { pieces.push(piece); piece = ""; }
          piece += character;
        }
        if (piece) pieces.push(piece);
        for (const text of pieces) {
          const width = font.widthOfTextAtSize(text, 10);
          if (x + width > 555) { x = 40; y -= 16; }
          if (y < 45) {
            requireValue(pdf.getPageCount() < 100, 422, "PAGE_LIMIT", "Document exceeds 100 pages.");
            page = pdf.addPage([595, 842]); y = 800; x = 40;
          }
          page.drawText(text, { x, y, size: 10, font, color: rgb(0.12, 0.15, 0.18) });
          x += width;
        }
      }
    }
    y -= 20;
  }
  return pdf.save({ useObjectStreams: false });
}
