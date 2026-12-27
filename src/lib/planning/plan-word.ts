import { crc32 } from "node:zlib";
import { isRtlText } from "./format";
import { buildWordContent, planWordLanguage, type WordLanguage } from "./plan-word-content";
import type { PlanningEvent, PlanningTask } from "./types";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const INK = "282622";
const OLIVE = "315B49";
const BRONZE = "885635";
const PALE = "EBF0EC";
const LINE = "D5DBD4";
const WIDTH = 9706;

export const PLAN_WORD_CONTENT_TYPE = WORD_TYPE + ".document";

const parts = { "document.xml": "document.main", "styles.xml": "styles", "header1.xml": "header", "footer1.xml": "footer" };
const CONTENT_TYPES = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + Object.entries(parts).map(([file, kind]) => '<Override PartName="/word/' + file + '" ContentType="' + WORD_TYPE + '.' + kind + '+xml"/>').join("")
  + "</Types>";

function relationships(rows: string[][]): string {
  return XML + '<Relationships xmlns="' + REL_NS + '">' + rows.map(([id, kind, target]) =>
    '<Relationship Id="' + id + '" Type="' + OFFICE_REL + "/" + kind + '" Target="' + target + '"/>',
  ).join("") + "</Relationships>";
}

const STYLES = XML + '<w:styles xmlns:w="' + WORD_NS + '">'
  + style("Normal", "Normal", 22, INK, 0, 90)
  + style("Title", "Title", 56, OLIVE, 0, 135, true)
  + style("Heading1", "heading 1", 29, OLIVE, 170, 70, true)
  + style("Kicker", "Document label", 19, BRONZE, 0, 80, true)
  + style("Meta", "Plan status", 20, BRONZE, 0, 200)
  + style("CardLabel", "Summary label", 18, BRONZE, 0, 55, true)
  + style("CardValue", "Summary value", 23, OLIVE, 0, 0, true)
  + style("Column", "Table heading", 20, "FFFFFF", 0, 0, true)
  + style("Cell", "Table text", 21, INK, 0, 0)
  + style("Total", "Table total", 21, OLIVE, 0, 0, true)
  + style("Furniture", "Page furniture", 18, OLIVE, 0, 0, true)
  + "</w:styles>";

function style(id: string, name: string, size: number, color: string, before: number, after: number, bold = false): string {
  const base = id === "Normal" ? ' w:default="1"' : "";
  const heading = id === "Heading1";
  const font = id === "Title" || heading ? "Georgia" : "Arial";
  return '<w:style w:type="paragraph" w:styleId="' + id + '"' + base + '><w:name w:val="' + name + '"/>'
    + (base ? "" : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>')
    + "<w:pPr>" + (heading || id === "Title" || id === "Kicker" || id === "CardLabel" ? "<w:keepNext/>" : "")
    + '<w:spacing w:before="' + before + '" w:after="' + after + '" w:line="264" w:lineRule="auto"/>'
    + (heading ? '<w:outlineLvl w:val="0"/>' : "") + "</w:pPr>"
    + '<w:rPr><w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '" w:cs="Arial"/>'
    + (bold ? "<w:b/><w:bCs/>" : "") + '<w:color w:val="' + color + '"/><w:sz w:val="' + size
    + '"/><w:szCs w:val="' + size + '"/><w:lang w:val="en-GB"/></w:rPr></w:style>';
}

function escapeText(text: string): string {
  return text.replace(/[^\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function runs(text: string, rtl: boolean): string {
  const pieces = rtl ? text.split(/([\p{Script=Latin}\d£€$]+(?:[ .,:+&/–-][\p{Script=Latin}\d£€$]+)*)/gu) : [text];
  return pieces.filter(Boolean).map((piece) => {
    const ar = isRtlText(piece);
    return '<w:r><w:rPr>' + (rtl || ar ? '<w:rtl w:val="' + (ar ? "1" : "0") + '"/>' : "")
      + (ar ? '<w:lang w:bidi="ar"/>' : "") + '</w:rPr><w:t xml:space="preserve">' + escapeText(piece) + '</w:t></w:r>';
  }).join("");
}

function paragraph(text: string, kind: string, rtl: boolean, extra: { keep?: boolean; border?: "top" | "bottom"; page?: boolean; right?: boolean } = {}): string {
  const border = extra.border ? '<w:pBdr><w:' + extra.border + ' w:val="single" w:sz="9" w:space="5" w:color="' + BRONZE + '"/></w:pBdr>' : "";
  return '<w:p><w:pPr><w:pStyle w:val="' + kind + '"/>' + (extra.keep ? "<w:keepNext/>" : "") + border
    // Word mirrors physical justification when paragraph bidi is on.
    + (rtl ? '<w:bidi/><w:jc w:val="left"/>' : extra.right ? '<w:jc w:val="right"/>' : "") + "</w:pPr>"
    + runs(text, rtl) + (extra.page ? '<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>' : "") + "</w:p>";
}

function cell(content: string, width: number, fill: string): string {
  return '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/><w:shd w:val="clear" w:fill="' + fill
    + '"/><w:vAlign w:val="center"/></w:tcPr>' + content + '</w:tc>';
}

function table(rows: { cells: string[]; header?: boolean }[], widths: number[], rtl: boolean, summary = false): string {
  const border = '<w:bottom w:val="single" w:sz="4" w:color="' + LINE + '"/>';
  const inner = '<w:insideH w:val="single" w:sz="4" w:color="' + LINE + '"/>';
  const margins = [["top", 105], ["left", 125], ["bottom", 105], ["right", 125]]
    .map(([edge, width]) => '<w:' + edge + ' w:w="' + width + '" w:type="dxa"/>').join("");
  return "<w:tbl><w:tblPr>" + (rtl ? "<w:bidiVisual/>" : "") + '<w:tblW w:w="' + WIDTH + '" w:type="dxa"/>'
    + '<w:jc w:val="' + (rtl ? "right" : "left") + '"/><w:tblBorders>' + (summary ? "" : border + inner)
    + '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>' + margins + '</w:tblCellMar></w:tblPr><w:tblGrid>'
    + widths.map((width) => '<w:gridCol w:w="' + width + '"/>').join("") + '</w:tblGrid>'
    + rows.map(({ cells, header }) => '<w:tr><w:trPr><w:cantSplit/>' + (header ? "<w:tblHeader/>" : "") + "</w:trPr>" + cells.join("") + "</w:tr>").join("")
    + "</w:tbl>";
}

function columnWidths(fractions: number[]): number[] {
  const widths = fractions.slice(0, -1).map((pct) => Math.round(WIDTH * pct / 100));
  return [...widths, WIDTH - widths.reduce((sum, width) => sum + width, 0)];
}

function furniture(tag: "hdr" | "ftr", text: string, rtl: boolean): string {
  return XML + '<w:' + tag + ' xmlns:w="' + WORD_NS + '">' + paragraph(text, "Furniture", rtl, {
    border: tag === "hdr" ? "bottom" : "top", page: tag === "ftr",
  }) + '</w:' + tag + '>';
}

/* ZIP storage is shared with the original local Word builder. */
function packageWord(parts: Record<string, string>): Buffer {
  const entries: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const [name, xml] of Object.entries(parts)) {
    const filename = Buffer.from(name);
    const data = Buffer.from(xml);
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12); // DOS date 1980-01-01
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);
    entries.push(local, filename, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    directory.push(central, filename);
    offset += local.length + filename.length + data.length;
  }

  const end = Buffer.alloc(22);
  const count = Object.keys(parts).length;
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.reduce((length, part) => length + part.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, ...directory, end]);
}

export function buildPlanWord(
  event: PlanningEvent,
  tasks: readonly PlanningTask[],
  generatedAt: Date = new Date(),
  language: WordLanguage = planWordLanguage(event),
): Buffer {
  const rtl = language === "ar";
  const { t, summary, sections, date, status, provisional } = buildWordContent(event, tasks, generatedAt, language);
  const body = [
    paragraph(t.document, "Kicker", rtl),
    paragraph(event.title, "Title", rtl),
    paragraph([status, provisional, t.issued + " " + date].filter(Boolean).join("  /  "), "Meta", rtl),
  ];
  // Keep one or two short rows of highlights together with the opening of the plan.
  for (let i = 0; i < summary.length; i += 3) {
    const group = summary.slice(i, i + 3);
    const widths = columnWidths(group.map(() => 100 / group.length));
    const cells = group.map(([label, value], index) => cell(
      paragraph(label, "CardLabel", rtl) + paragraph(value, "CardValue", rtl),
      widths[index], PALE));
    body.push(table([{ cells }], widths, rtl, true));
  }
  for (const section of sections) {
    body.push(paragraph(section.label, "Heading1", rtl));
    if (section.table) {
      const { headings, rows, widths: proportions, totals, numericColumn } = section.table;
      const widths = columnWidths(proportions);
      const header = { header: true, cells: headings.map((title, i) => cell(
        paragraph(title, "Column", rtl, { keep: true, right: i === numericColumn }), widths[i], OLIVE)) };
      const data = rows.map((row, index) => ({ cells: row.map((value, i) => cell(
        paragraph(value, "Cell", rtl, { right: i === numericColumn }), widths[i], index % 2 === 0 ? "FFFFFF" : "F5F7F4")) }));
      if (totals) data.push({ cells: totals.map((value, i) => cell(
        paragraph(value, "Total", rtl, { right: i === numericColumn }), widths[i], PALE)) });
      body.push(table([header, ...data], widths, rtl));
    }
    for (const item of section.lines ?? []) {
      for (const line of item.split(/\r?\n/).filter((line) => line.trim())) {
        body.push(paragraph((section.checklist ? "☐  " : "") + line.trim(), "Normal", rtl));
      }
    }
  }

  return packageWord({
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": relationships([["rId1", "officeDocument", "word/document.xml"]]),
    "word/_rels/document.xml.rels": relationships([
      ["rId1", "styles", "styles.xml"], ["rId2", "header", "header1.xml"], ["rId3", "footer", "footer1.xml"],
    ]),
    "word/document.xml": XML + '<w:document xmlns:w="' + WORD_NS + '" xmlns:r="' + OFFICE_REL + '"><w:body>'
      + body.join("") + '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/>'
      + '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1400" w:right="1100" w:bottom="1200" w:left="1100" w:header="560" w:footer="560" w:gutter="0"/>'
      + (rtl ? "<w:bidi/>" : "") + "</w:sectPr></w:body></w:document>",
    "word/styles.xml": STYLES,
    "word/header1.xml": furniture("hdr", t.brand, rtl),
    "word/footer1.xml": furniture("ftr", t.document + "    /    " + t.page + " ", rtl),
  });
}
