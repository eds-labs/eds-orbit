import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { finished } from "node:stream/promises";
import { create as openFont, type Font } from "fontkit";
import PDFDocument from "pdfkit";
import { DomainError } from "../shared.ts";

type PdfImage = { bytes: Buffer; alt: string };
export type TechnicalPdfPlan = {
  language: string;
  heading: string;
  subtitle: string;
  issuer: string;
  generatedAt: string;
  revision: string;
  logo?: Buffer;
  image?: PdfImage;
  identity: Array<{ label: string; value: string }>;
  sections: Array<{
    title: string;
    description?: string;
    rows?: Array<{ label: string; value: string }>;
  }>;
};

// PDF.js already distributes these TrueType fonts and their embedding license.
// Resolve the pinned package once so all installations render from the same font.
const require = createRequire(import.meta.url);
const fontDirectory = join(
  dirname(require.resolve("pdfjs-dist/package.json")),
  "standard_fonts",
);
let fontPair:
  { regular: Buffer; bold: Buffer; metrics: [Font, Font] } | undefined;
function fonts() {
  if (!fontPair) {
    try {
      const regular = readFileSync(
        join(fontDirectory, "LiberationSans-Regular.ttf"),
      );
      const bold = readFileSync(join(fontDirectory, "LiberationSans-Bold.ttf"));
      fontPair = {
        regular,
        bold,
        metrics: [openFont(regular) as Font, openFont(bold) as Font],
      };
    } catch {
      throw new DomainError("DATASHEET_FONT_UNAVAILABLE", 503);
    }
  }
  return fontPair;
}

const supportedScripts = new Set(["Latn", "Cyrl", "Grek"]);
const supportedCharacter =
  /^[\p{Script_Extensions=Latin}\p{Script_Extensions=Greek}\p{Script_Extensions=Cyrillic}\p{Script=Common}\p{Script=Inherited}]$/u;
const formattingCharacter = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;

export function assertTechnicalPdfLanguage(language: string) {
  const script = new Intl.Locale(language).maximize().script;
  if (!script || !supportedScripts.has(script))
    throw new DomainError("DATASHEET_LANGUAGE_UNSUPPORTED", 422);
}

function pdfText(value: string) {
  return value
    .normalize("NFC")
    .replace(/\r\n|\r|[\u2028\u2029]/gu, "\n")
    .replace(/\t/gu, "    ");
}

function assertText(fonts: [Font, Font], values: readonly string[]) {
  for (const raw of values) {
    for (const line of pdfText(raw).split("\n")) {
      for (const rune of line) {
        if (
          !supportedCharacter.test(rune) ||
          formattingCharacter.test(rune) ||
          !fonts.every((font) =>
            font.hasGlyphForCodePoint(rune.codePointAt(0)!),
          )
        )
          throw new DomainError("DATASHEET_GLYPH_UNSUPPORTED", 422);
      }
      if (
        line &&
        fonts.some((font) =>
          font.layout(line).glyphs.some(({ id }) => id === 0),
        )
      )
        throw new DomainError("DATASHEET_GLYPH_UNSUPPORTED", 422);
    }
  }
}

const margin = 48;
const contentWidth = 499;
const ink = "#172b42";
const blue = "#224f77";
const muted = "#425770";
const lineColor = "#cbd9e7";
const pageLimit = 80;
const sizeLimit = 2_000_000;

export async function renderTechnicalPdf(
  plan: TechnicalPdfPlan,
): Promise<Buffer> {
  assertTechnicalPdfLanguage(plan.language);
  const { regular, bold, metrics } = fonts();
  const values = [
    plan.heading,
    plan.subtitle,
    plan.issuer,
    plan.revision,
    plan.generatedAt,
    plan.image?.alt ?? "",
    ...plan.identity.flatMap(({ label, value }) => [label, value]),
    ...plan.sections.flatMap(({ title, description, rows }) => [
      title,
      description ?? "",
      ...(rows?.flatMap(({ label, value }) => [label, value]) ?? []),
    ]),
  ];
  // Avoid running font shaping and pagination over unbounded database fields.
  if (values.reduce((sum, value) => sum + value.length, 0) > 80_000)
    throw new DomainError("DATASHEET_SIZE_LIMIT", 422);
  assertText(metrics, values);

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: margin, left: margin, right: margin, bottom: 56 },
    bufferPages: true,
    lang: plan.language,
    info: {
      Title: plan.heading,
      Author: plan.issuer,
      CreationDate: new Date(plan.generatedAt),
    },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  let pageCount = 1;
  doc.on("pageAdded", () => {
    if (++pageCount > pageLimit)
      throw new DomainError("DATASHEET_SIZE_LIMIT", 422);
  });
  doc.registerFont("Regular", regular);
  doc.registerFont("Bold", bold);
  const text = (value: string, size = 10.5, font = "Regular", color = ink) =>
    doc
      .font(font)
      .fontSize(size)
      .fillColor(color)
      .text(pdfText(value), margin, doc.y, { width: contentWidth, lineGap: 2 });
  const space = (points: number) => {
    if (doc.y + points > doc.page.maxY()) doc.addPage();
  };
  const rule = () =>
    doc
      .strokeColor(lineColor)
      .lineWidth(0.55)
      .moveTo(margin, doc.y)
      .lineTo(margin + contentWidth, doc.y)
      .stroke();

  function row({ label, value }: { label: string; value: string }) {
    const labelWidth = 143;
    const valueX = margin + labelWidth + 18;
    const valueWidth = contentWidth - labelWidth - 18;
    const left = pdfText(label);
    const right = pdfText(value);
    const height = Math.max(
      doc
        .font("Bold")
        .fontSize(9.5)
        .heightOfString(left, { width: labelWidth, lineGap: 1 }),
      doc
        .font("Regular")
        .fontSize(10.5)
        .heightOfString(right, { width: valueWidth, lineGap: 1 }),
    );
    if (height + 12 > doc.page.maxY() - margin) {
      text(label, 9.5, "Bold", muted);
      text(value);
      doc.y += 8;
      return;
    }
    space(height + 12);
    const start = doc.y;
    doc
      .font("Bold")
      .fontSize(9.5)
      .fillColor(muted)
      .text(left, margin, start, { width: labelWidth, lineGap: 1 });
    doc
      .font("Regular")
      .fontSize(10.5)
      .fillColor(ink)
      .text(right, valueX, start, { width: valueWidth, lineGap: 1 });
    doc.y = start + height + 6;
    rule();
    doc.y += 6;
  }

  try {
    if (plan.logo) {
      doc.image(plan.logo, margin + contentWidth - 92, doc.y, {
        fit: [92, 40],
        align: "right",
        valign: "center",
      });
      doc.y += 49;
    }
    text(plan.issuer, 11, "Bold", blue);
    doc.y += 6;
    text(plan.subtitle, 10.5, "Regular", muted);
    doc.y += 7;
    text(plan.heading, 26, "Bold");
    doc.y += 8;
    text(plan.revision, 9, "Regular", muted);
    doc.y += 12;
    rule();
    doc.y += 10;
    for (const field of plan.identity) row(field);
    if (plan.image) {
      space(234);
      doc.y += 8;
      doc.image(plan.image.bytes, margin, doc.y, {
        fit: [contentWidth, 206],
        align: "center",
        valign: "center",
      });
      doc.y += 218;
      if (plan.image.alt) text(plan.image.alt, 8.5, "Regular", muted);
    }
    for (const section of plan.sections) {
      space(52);
      doc.y += 9;
      text(section.title, 15, "Bold", blue);
      doc.y += 5;
      if (section.description !== undefined) text(section.description);
      for (const field of section.rows ?? []) row(field);
    }
    const pages = doc.bufferedPageRange();
    for (let index = 0; index < pages.count; index += 1) {
      doc.switchToPage(pages.start + index);
      doc
        .font("Regular")
        .fontSize(8)
        .fillColor(muted)
        .text(
          `${index + 1} / ${pages.count}`,
          margin + contentWidth - 42,
          doc.page.height - 32,
          { lineBreak: false },
        );
    }
    doc.end();
    await finished(doc);
  } catch (error) {
    doc.destroy();
    if (error instanceof DomainError) throw error;
    throw new DomainError("DATASHEET_PDF_FAILED", 422);
  }
  const result = Buffer.concat(chunks);
  if (result.length > sizeLimit)
    throw new DomainError("DATASHEET_SIZE_LIMIT", 422);
  return result;
}
