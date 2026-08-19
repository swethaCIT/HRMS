import { SubmissionSummary, SummaryRow } from './onboarding-submission.summary';

/**
 * A small, dependency-free PDF writer for the onboarding submission sheet.
 *
 * Why hand-rolled rather than pdfkit/puppeteer: this is the only place in the
 * backend that needs a PDF, and the alternatives cost either a native/font
 * dependency tree or a headless Chromium (~300MB) that the free Render tier
 * cannot hold. What is needed here is one text-only, two-font, A4 document, so
 * the format is written out directly.
 *
 * Scope of the implementation, stated plainly so nobody mistakes it for a
 * general PDF library: uncompressed content streams, the two standard base-14
 * Helvetica faces (never embedded, so no font licensing or subsetting), and
 * WinAnsi/latin1 text. Anything outside latin1 is transliterated (see
 * `sanitize`) rather than silently emitting a byte the viewer will misread.
 */

const PAGE_WIDTH = 595.28; // A4 at 72dpi
const PAGE_HEIGHT = 841.89;
const MARGIN = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const LABEL_WIDTH = 150;
const VALUE_X = MARGIN + LABEL_WIDTH;
const VALUE_WIDTH = CONTENT_WIDTH - LABEL_WIDTH;

const FONT_REGULAR = 'F1';
const FONT_BOLD = 'F2';

/**
 * Advance widths (per 1000 units) for printable ASCII, from the Adobe AFM
 * metrics for the two faces. Needed because word wrapping has to know how wide
 * a string is, and a fixed average-character guess either overflows the margin
 * on wide text or wastes half the line on narrow text.
 */
const WIDTHS_REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];

const WIDTHS_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];

/** Any code outside the table falls back to the width of a lowercase 'n'. */
function charWidth(code: number, bold: boolean): number {
  const table = bold ? WIDTHS_BOLD : WIDTHS_REGULAR;
  if (code >= 32 && code <= 126) return table[code - 32];
  return bold ? 611 : 556;
}

function textWidth(text: string, size: number, bold: boolean): number {
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    total += charWidth(text.charCodeAt(i), bold);
  }
  return (total * size) / 1000;
}

/**
 * Maps text into the latin1 range the content stream is encoded in. The
 * substitutions are the characters that actually turn up in this data — smart
 * quotes and dashes pasted out of Word, and the rupee sign in a CTC field —
 * so they degrade to something readable instead of a wrong glyph.
 */
function sanitize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/₹/g, 'INR ')
    .replace(/\u00A0/g, ' ')
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0);
      // Tab, newline, and everything latin1 can represent survive as-is.
      return code === 9 || code === 10 || (code >= 32 && code <= 255)
        ? ch
        : '?';
    })
    .join('');
}

/** Escapes the three characters that terminate or nest a PDF literal string. */
function escapeString(text: string): string {
  return text.replace(/[\\()]/g, (ch) => `\\${ch}`);
}

/**
 * Greedy word wrap. Words longer than the line (an unbroken 60-character
 * account holder name, a storage path) are split mid-word rather than allowed
 * to run off the page.
 */
function wrap(
  text: string,
  maxWidth: number,
  size: number,
  bold: boolean,
): string[] {
  const lines: string[] = [];
  for (const paragraph of sanitize(text).split('\n')) {
    let current = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (textWidth(candidate, size, bold) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = '';
      }
      let rest = word;
      while (textWidth(rest, size, bold) > maxWidth) {
        let cut = 1;
        while (
          cut < rest.length &&
          textWidth(rest.slice(0, cut + 1), size, bold) <= maxWidth
        ) {
          cut++;
        }
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
    lines.push(current);
  }
  // A trailing empty line would render as a blank row; a genuinely empty value
  // is already replaced with "Not provided" upstream.
  return lines.filter((line, i) => line !== '' || i === 0);
}

/** Accumulates content-stream operators, opening a new page when the cursor runs past the bottom margin. */
class PdfCanvas {
  private readonly pages: string[][] = [];
  private current: string[] = [];
  private y = PAGE_HEIGHT - MARGIN;

  constructor() {
    this.pages.push(this.current);
  }

  private newPage(): void {
    this.current = [];
    this.pages.push(this.current);
    this.y = PAGE_HEIGHT - MARGIN;
  }

  private ensure(height: number): void {
    if (this.y - height < MARGIN) this.newPage();
  }

  text(value: string, x: number, size: number, bold: boolean, grey = 0): void {
    this.current.push(
      `BT ${grey} ${grey} ${grey} rg /${bold ? FONT_BOLD : FONT_REGULAR} ${size} Tf ` +
        `1 0 0 1 ${x.toFixed(2)} ${this.y.toFixed(2)} Tm (${escapeString(value)}) Tj ET`,
    );
  }

  gap(height: number): void {
    this.y -= height;
  }

  /** A single wrapped block of text starting at `x`, advancing the cursor past it. */
  block(
    value: string,
    x: number,
    maxWidth: number,
    size: number,
    bold: boolean,
    leading: number,
    grey = 0,
  ): void {
    for (const line of wrap(value, maxWidth, size, bold)) {
      this.ensure(leading);
      this.text(line, x, size, bold, grey);
      this.y -= leading;
    }
  }

  rule(grey = 0.8): void {
    this.ensure(8);
    this.current.push(
      `${grey} ${grey} ${grey} rg ${MARGIN} ${(this.y + 4).toFixed(2)} ${CONTENT_WIDTH} 0.6 re f`,
    );
    this.y -= 8;
  }

  /**
   * A label/value pair. The value wraps in its own column and the cursor
   * advances by whichever side is taller, so a three-line address cannot
   * overlap the next row's label.
   */
  row(row: SummaryRow, size = 9.5, leading = 13): void {
    const labelLines = wrap(`${row.label}`, LABEL_WIDTH - 8, size, true);
    const valueLines = wrap(row.value, VALUE_WIDTH, size, false);
    const height = Math.max(labelLines.length, valueLines.length) * leading;
    this.ensure(height);

    const top = this.y;
    labelLines.forEach((line, i) => {
      this.y = top - i * leading;
      this.text(line, MARGIN, size, true, 0.25);
    });
    valueLines.forEach((line, i) => {
      this.y = top - i * leading;
      this.text(line, VALUE_X, size, false);
    });
    this.y = top - height;
  }

  streams(): string[] {
    return this.pages.map((ops) => ops.join('\n'));
  }
}

/** `D:YYYYMMDDHHmmSSZ` — the PDF date syntax, in UTC so it needs no offset field. */
function pdfDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `D:${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

/** Assembles numbered objects into a valid file with a byte-accurate xref table. */
function assemble(objects: string[]): Buffer {
  const header = '%PDF-1.4\n';
  const chunks: string[] = [header];
  const offsets: number[] = [];
  let offset = Buffer.byteLength(header, 'latin1');

  objects.forEach((body, index) => {
    const serialized = `${index + 1} 0 obj\n${body}\nendobj\n`;
    offsets.push(offset);
    chunks.push(serialized);
    offset += Buffer.byteLength(serialized, 'latin1');
  });

  // Every xref entry must be exactly 20 bytes, including its two-byte EOL.
  const xref = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
  ].join('');

  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R ` +
    `/ID [<${'0'.repeat(32)}> <${'0'.repeat(32)}>] >>\nstartxref\n${offset}\n%%EOF\n`;

  return Buffer.from([...chunks, xref, trailer].join(''), 'latin1');
}

/**
 * Renders a completed onboarding submission as a single A4 PDF for HR.
 *
 * Contains exactly what the candidate submitted plus the record-level context
 * HR needs to act on it. Document *files* are listed by name and category
 * only — the bytes stay in Supabase Storage behind short-lived signed URLs, so
 * an ID proof never ends up embedded in an email attachment.
 */
export function buildSubmissionPdf(
  summary: SubmissionSummary,
  options: { company?: string; generatedAt?: Date } = {},
): Buffer {
  const now = options.generatedAt ?? new Date();
  const canvas = new PdfCanvas();

  canvas.block(summary.title, MARGIN, CONTENT_WIDTH, 17, true, 22);
  canvas.block(
    `${options.company ?? 'HRMS'} — generated ${now.toISOString().slice(0, 10)}`,
    MARGIN,
    CONTENT_WIDTH,
    9,
    false,
    14,
    0.45,
  );
  canvas.rule();
  canvas.gap(6);

  for (const row of summary.meta) canvas.row(row);

  for (const section of summary.sections) {
    canvas.gap(12);
    canvas.block(
      section.label.toUpperCase(),
      MARGIN,
      CONTENT_WIDTH,
      11,
      true,
      15,
    );
    canvas.rule(0.85);
    for (const row of section.rows) canvas.row(row);
  }

  canvas.gap(12);
  canvas.block('DOCUMENTS UPLOADED', MARGIN, CONTENT_WIDTH, 11, true, 15);
  canvas.rule(0.85);
  if (summary.documents.length) {
    for (const row of summary.documents) canvas.row(row);
  } else {
    canvas.block('None', MARGIN, CONTENT_WIDTH, 9.5, false, 13);
  }

  if (summary.missingDocuments.length) {
    canvas.gap(12);
    canvas.block(
      'DOCUMENTS STILL MISSING',
      MARGIN,
      CONTENT_WIDTH,
      11,
      true,
      15,
    );
    canvas.rule(0.85);
    for (const label of summary.missingDocuments) {
      canvas.block(`- ${label}`, MARGIN, CONTENT_WIDTH, 9.5, false, 13);
    }
  }

  const streams = canvas.streams();

  // Object numbering: 1 catalog, 2 pages, 3/4 fonts, then a page and a content
  // stream per page, and finally the info dictionary the trailer points at.
  const firstPageObj = 5;
  const pageObjNumbers = streams.map((_, i) => firstPageObj + i * 2);

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${streams.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];

  streams.forEach((stream, i) => {
    const contentObj = firstPageObj + i * 2 + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /${FONT_REGULAR} 3 0 R /${FONT_BOLD} 4 0 R >> >> ` +
        `/Contents ${contentObj} 0 R >>`,
    );
    objects.push(
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    );
  });

  objects.push(
    `<< /Title (${escapeString(sanitize(summary.title))}) /Producer (HRMS) /CreationDate (${pdfDate(now)}) >>`,
  );

  return assemble(objects);
}
