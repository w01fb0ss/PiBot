import { OfficeError } from "../errors.ts";
import type { OfficePackage } from "../ooxml/package.ts";
import { applyEdits, decodeText, escapeText } from "./xml-text.ts";

/**
 * A loop block was replaced by `produced` rows where the template had `count` rows starting at `from`
 * (1-based). Rows below the insertion point move by `produced - count`; ranges that start above and end
 * below it must grow or shrink with it, or Excel shows ranges pointing at the wrong data.
 */
export interface RowShift {
  readonly from: number;
  readonly count: number;
  readonly produced: number;
}

const ROW = /(\$?[A-Z]{1,3})(\$?)(\d+)/gu;
const A1_REF = /^(\$?[A-Z]{1,3})(\$?)([1-9]\d*)(?::(\$?[A-Z]{1,3})(\$?)([1-9]\d*))?/iu;
const WHOLE_COL = /^\$?[A-Z]{1,3}:\$?[A-Z]{1,3}/iu;
const NUMBER_LITERAL = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u;
const UNQUOTED_SHEET_3D = /^([\p{L}\p{N}_.]+):([\p{L}\p{N}_.]+)!/u;
const UNQUOTED_SHEET = /^([\p{L}\p{N}_.]+)!/u;
const ERROR_LITERAL = /^#(?:N\/A|GETTING_DATA|[A-Z0-9_/]+[!?])/iu;
const IDENTIFIER = /^[\p{L}\p{N}_.$]+/u;
const IDENT_CHAR = /[\p{L}\p{N}_.$]/u;

interface ParsedCell {
  readonly col: string;
  readonly abs: string;
  readonly row: number;
}

interface ParsedRef {
  readonly raw: string;
  readonly length: number;
  readonly head: ParsedCell;
  readonly tail?: ParsedCell;
}

function isExcelColumn(letters: string) {
  const bare = letters.startsWith("$") ? letters.slice(1) : letters;
  let index = 0;
  for (const char of bare.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index >= 1 && index <= 16_384;
}

function hasCleanRefBoundary(text: string, end: number) {
  const next = text[end];
  return next === undefined || (!IDENT_CHAR.test(next) && next !== "(" && next !== "!");
}

function matchA1Ref(text: string, offset: number): ParsedRef | undefined {
  const match = A1_REF.exec(text.slice(offset));
  if (!match) return undefined;
  const [, headCol, headAbs, headRow, tailCol, tailAbs, tailRow] = match;
  if (!headCol || !headRow || !isExcelColumn(headCol)) return undefined;
  if (tailCol && tailRow) {
    if (!isExcelColumn(tailCol) || !hasCleanRefBoundary(text, offset + match[0].length))
      return undefined;
    return {
      raw: match[0],
      length: match[0].length,
      head: { col: headCol, abs: headAbs ?? "", row: Number(headRow) },
      tail: { col: tailCol, abs: tailAbs ?? "", row: Number(tailRow) },
    };
  }
  if (!hasCleanRefBoundary(text, offset + match[0].length)) return undefined;
  return {
    raw: match[0],
    length: match[0].length,
    head: { col: headCol, abs: headAbs ?? "", row: Number(headRow) },
  };
}

function matchWholeCol(text: string, offset: number) {
  const match = WHOLE_COL.exec(text.slice(offset));
  if (!match) return undefined;
  const [first = "", second = ""] = match[0].split(":");
  if (!isExcelColumn(first) || !isExcelColumn(second)) return undefined;
  return hasCleanRefBoundary(text, offset + match[0].length) ? match[0].length : undefined;
}

function formatRef(ref: ParsedRef, mapCell: (cell: ParsedCell, edge: "start" | "end") => number) {
  const head = `${ref.head.col}${ref.head.abs}${mapCell(ref.head, "start")}`;
  if (!ref.tail) return head;
  return `${head}:${ref.tail.col}${ref.tail.abs}${mapCell(ref.tail, "end")}`;
}

function rewriteXmlFormula(raw: string, transform: (decoded: string) => string) {
  const decoded = decodeText(raw);
  const shifted = transform(decoded);
  return shifted === decoded ? raw : escapeText(shifted);
}

interface FormulaRewriteOptions {
  readonly targetSheet?: string;
  readonly shiftUnqualified: boolean;
  readonly shiftQualified: (sheet: string) => boolean;
  readonly strictTarget: boolean;
  readonly mapCell: (cell: ParsedCell, edge: "start" | "end") => number;
}

/**
 * Single-pass lexical formula rewriter. Preserves double-quoted strings, bracketed table/workbook
 * references, function calls (`LOG10(...)`, `ATAN2(...)`), numeric/scientific literals (`1E5`),
 * named identifiers, and sheet prefixes (`Q2!`, `'FY2'!`) while shifting real A1 references.
 */
function rewriteFormula(text: string, options: FormulaRewriteOptions) {
  const target = options.targetSheet?.toLowerCase();
  const matchesTarget = (sheet: string) => target !== undefined && sheet.toLowerCase() === target;
  let out = "";
  let i = 0;
  let afterBracket = false;

  const consumeQualifiedTarget = (prefix: string, sheet: string, unsupported: boolean) => {
    out += prefix;
    const ref = matchA1Ref(text, i);
    if (unsupported) {
      if (ref) {
        out += ref.raw;
        i += ref.length;
      }
      return;
    }
    if (ref) {
      out += options.shiftQualified(sheet) ? formatRef(ref, options.mapCell) : ref.raw;
      i += ref.length;
      return;
    }
    const wholeCol = matchWholeCol(text, i);
    if (wholeCol !== undefined) {
      out += text.slice(i, i + wholeCol);
      i += wholeCol;
      return;
    }
    if (options.strictTarget && matchesTarget(sheet)) {
      throw new OfficeError("office_template_unsupported");
    }
  };

  while (i < text.length) {
    const char = text[i] as string;

    if (char === '"') {
      const start = i++;
      while (i < text.length) {
        if (text[i++] !== '"') continue;
        if (text[i] === '"') {
          i++;
          continue;
        }
        break;
      }
      out += text.slice(start, i);
      afterBracket = false;
      continue;
    }

    if (char === "[") {
      const start = i++;
      let depth = 1;
      while (i < text.length && depth > 0) {
        const current = text[i++];
        if (current === "[") depth++;
        else if (current === "]") depth--;
      }
      out += text.slice(start, i);
      afterBracket = true;
      continue;
    }

    if (char === "#") {
      const err = ERROR_LITERAL.exec(text.slice(i));
      if (err) {
        out += err[0];
        i += err[0].length;
        afterBracket = false;
        continue;
      }
    }

    if (char === "'") {
      const start = i++;
      while (i < text.length) {
        if (text[i++] !== "'") continue;
        if (text[i] === "'") {
          i++;
          continue;
        }
        break;
      }
      const rawQuoted = text.slice(start, i);
      if (text[i] === "!") {
        i++;
        const unescaped = rawQuoted.slice(1, -1).replaceAll("''", "'");
        const isComplex = unescaped.includes("[") || unescaped.includes(":");
        if (isComplex) {
          const sheetSpec = unescaped.replace(/^\[[^\]]*\]/u, "");
          if (options.strictTarget && sheetSpec.split(":").some((part) => matchesTarget(part))) {
            throw new OfficeError("office_template_unsupported");
          }
          consumeQualifiedTarget(`${rawQuoted}!`, unescaped, true);
        } else {
          consumeQualifiedTarget(`${rawQuoted}!`, unescaped, false);
        }
      } else {
        out += rawQuoted;
      }
      afterBracket = false;
      continue;
    }

    if (IDENT_CHAR.test(char)) {
      const rest = text.slice(i);
      const sheet3d = char !== "$" ? UNQUOTED_SHEET_3D.exec(rest) : null;
      if (sheet3d) {
        const [, first = "", second = ""] = sheet3d;
        i += sheet3d[0].length;
        if (options.strictTarget && (matchesTarget(first) || matchesTarget(second))) {
          throw new OfficeError("office_template_unsupported");
        }
        consumeQualifiedTarget(sheet3d[0], first, true);
        afterBracket = false;
        continue;
      }

      const sheetMatch = char !== "$" ? UNQUOTED_SHEET.exec(rest) : null;
      if (sheetMatch) {
        const sheetName = sheetMatch[1] as string;
        i += sheetMatch[0].length;
        if (afterBracket) {
          if (options.strictTarget && matchesTarget(sheetName)) {
            throw new OfficeError("office_template_unsupported");
          }
          consumeQualifiedTarget(sheetMatch[0], sheetName, true);
        } else {
          consumeQualifiedTarget(sheetMatch[0], sheetName, false);
        }
        afterBracket = false;
        continue;
      }

      if (char >= "0" && char <= "9") {
        const num = NUMBER_LITERAL.exec(rest);
        if (num && hasCleanRefBoundary(text, i + num[0].length)) {
          out += num[0];
          i += num[0].length;
          afterBracket = false;
          continue;
        }
      }

      if (!afterBracket) {
        const ref = matchA1Ref(text, i);
        if (ref) {
          out += options.shiftUnqualified ? formatRef(ref, options.mapCell) : ref.raw;
          i += ref.length;
          afterBracket = false;
          continue;
        }
      }

      const ident = IDENTIFIER.exec(rest);
      if (ident) {
        out += ident[0];
        i += ident[0].length;
        afterBracket = false;
        continue;
      }
    }

    out += char;
    i++;
    afterBracket = false;
  }

  return out;
}

function mapRow(row: number, shift: RowShift, edge: "start" | "end") {
  if (row < shift.from) return row;
  const delta = shift.produced - shift.count;
  if (row >= shift.from + shift.count) return row + delta;
  // A range edge inside the repeated block: its start stays at the block, its end follows the block
  // to the last produced row, so "B2:B5" becomes "B2:B8" instead of pointing at the data below.
  return edge === "start" ? shift.from : shift.from + Math.max(shift.produced, 1) - 1;
}

function shiftEndpoint(endpoint: string, shift: RowShift, edge: "start" | "end") {
  return endpoint.replace(
    ROW,
    (_match, letters: string, absolute: string, row: string) =>
      `${letters}${absolute}${mapRow(Number(row), shift, edge)}`,
  );
}

/**
 * Shifts only the row part of an A1 reference; absolute rows ($5) move too, whole columns stay.
 * Both ends are mapped separately so a region spanning the insertion point grows with it.
 */
function shiftRef(reference: string, shift: RowShift) {
  const [first = "", second] = reference.split(":");
  const head = shiftEndpoint(first, shift, "start");
  return second === undefined ? head : `${head}:${shiftEndpoint(second, shift, "end")}`;
}

function shiftList(value: string, shift: RowShift) {
  return value
    .split(/\s+/u)
    .filter(Boolean)
    .map((reference) => shiftRef(reference, shift))
    .join(" ");
}

/** Rewrites `Sheet!$A$1:$B$5` (and quoted sheet names) that point at the shifted sheet. */
export function shiftFormula(text: string, name: string, shift: RowShift) {
  const target = name.toLowerCase();
  return rewriteFormula(text, {
    targetSheet: name,
    shiftUnqualified: false,
    shiftQualified: (sheet) => sheet.toLowerCase() === target,
    strictTarget: true,
    mapCell: (cell, edge) => mapRow(cell.row, shift, edge),
  });
}

/** Shifts only relative row references while preserving `$` rows, functions, numbers, and sheet names. */
export function shiftRelativeFormula(formula: string, delta: number) {
  if (!delta) return formula;
  return rewriteFormula(formula, {
    shiftUnqualified: true,
    shiftQualified: () => true,
    strictTarget: false,
    mapCell: (cell) => (cell.abs ? cell.row : Math.max(1, cell.row + delta)),
  });
}

/**
 * Rewrites the cell references of one formula with the same expand/shift rule as sheet ranges, so a
 * `SUM(B2:B5)` inside a moved row keeps counting the rows the loop just inserted. Quoted text and the
 * `$` markers are preserved; a reference to another sheet is shifted only when it is ours.
 */
function shiftFormulaBody(body: string, name: string, shift: RowShift, onlyQualified: boolean) {
  const target = name.toLowerCase();
  return rewriteFormula(body, {
    targetSheet: name,
    shiftUnqualified: !onlyQualified,
    shiftQualified: (sheet) => sheet.toLowerCase() === target,
    strictTarget: false,
    mapCell: (cell, edge) => mapRow(cell.row, shift, edge),
  });
}

const FORMULA = /(<f\b[^>]*>)([^<]*)(<\/f>)/gu;
const ROW_TAG = /<row\b[^>]*?\sr="(\d+)"[^>]*>[\s\S]*?<\/row>/gu;

/**
 * Formula edits for one worksheet part. `skipGenerated` leaves the rows the loop itself produced
 * alone: their references were already copied relative to each item, and shifting them again would
 * break the per-row formulas (`=B2*C2` replicated as `=B3*C3`, ...).
 */
function formulaEdits(source: string, name: string, shift: RowShift, skipGenerated: boolean) {
  const edits: Edit[] = [];
  const generatedEnd = shift.from + Math.max(shift.produced, 1);
  for (const row of source.matchAll(ROW_TAG)) {
    const number = Number(row[1]);
    if (skipGenerated && number >= shift.from && number < generatedEnd) continue;
    const rowStart = row.index ?? 0;
    for (const formula of row[0].matchAll(FORMULA)) {
      const open = formula[1] ?? "";
      const body = formula[2] ?? "";
      const shifted = rewriteXmlFormula(body, (decoded) =>
        shiftFormulaBody(decoded, name, shift, !skipGenerated),
      );
      if (shifted === body) continue;
      const start = rowStart + (formula.index ?? 0) + open.length;
      edits.push({ start, end: start + body.length, value: shifted });
    }
  }
  return edits;
}

type Edit = { start: number; end: number; value: string };

function attrEdits(source: string, tag: string, attribute: string, shift: RowShift) {
  const pattern = new RegExp(`(<(?:[\\w.-]+:)?${tag}\\b[^>]*?\\s${attribute}=")([^"]*)(")`, "gu");
  const edits: Edit[] = [];
  for (const match of source.matchAll(pattern)) {
    const shifted = shiftList(match[2] as string, shift);
    if (shifted === match[2]) continue;
    edits.push({
      start: match.index,
      end: match.index + match[0].length,
      value: `${match[1]}${shifted}${match[3]}`,
    });
  }
  return edits;
}

function textEdits(source: string, tag: string, shift: RowShift, name?: string) {
  const pattern = new RegExp(`(<${tag}\\b[^>]*>)([^<]*)(</${tag}>)`, "gu");
  const edits: Edit[] = [];
  for (const match of source.matchAll(pattern)) {
    const body = match[2] as string;
    const shifted = name
      ? rewriteXmlFormula(body, (decoded) => shiftFormula(decoded, name, shift))
      : shiftList(body, shift);
    if (shifted === body) continue;
    edits.push({
      start: match.index,
      end: match.index + match[0].length,
      value: `${match[1]}${shifted}${match[3]}`,
    });
  }
  return edits;
}

function apply(pkg: OfficePackage, part: string, edits: Edit[]) {
  if (!edits.length) return false;
  pkg.replaceXml(part, applyEdits(pkg.xml(part).source, edits));
  return true;
}

/**
 * Worksheet ranges that address rows: dimensions, merged cells, conditional formats, data validation,
 * hyperlinks and the sheet autofilter. All of them share the same row arithmetic, so one pass covers
 * them; missing one leaves Excel pointing at the wrong rows.
 */
function shiftSheet(pkg: OfficePackage, part: string, name: string, shift: RowShift) {
  const source = pkg.xml(part).source;
  return apply(pkg, part, [
    ...attrEdits(source, "dimension", "ref", shift),
    ...attrEdits(source, "mergeCell", "ref", shift),
    ...attrEdits(source, "conditionalFormatting", "sqref", shift),
    ...textEdits(source, "xm:sqref", shift),
    ...attrEdits(source, "dataValidation", "sqref", shift),
    ...attrEdits(source, "hyperlink", "ref", shift),
    ...attrEdits(source, "autoFilter", "ref", shift),
    ...formulaEdits(source, name, shift, true),
  ]);
}

/**
 * Other sheets keep their own rows, but formulas there that name this sheet address the rows that
 * just moved; leaving them alone would make a cross-sheet total miss the inserted rows.
 */
function shiftOtherSheets(pkg: OfficePackage, ownPart: string, name: string, shift: RowShift) {
  let changed = false;
  for (const part of pkg.names())
    if (/^xl\/worksheets\/[^/]+\.xml$/u.test(part) && part !== ownPart)
      changed = apply(pkg, part, formulaEdits(pkg.xml(part).source, name, shift, false)) || changed;
  return changed;
}

/** Tables live in their own parts, reached through the worksheet's `tableParts` relationships. */
function shiftTables(pkg: OfficePackage, sheetPart: string, shift: RowShift) {
  let changed = false;
  // `relationships` already resolves targets to part names, so the table parts are found directly.
  for (const rel of pkg.relationships(sheetPart)) {
    const target = rel.target;
    if (!target || !/(?:^|\/)tables\/[^/]+\.xml$/u.test(target)) continue;
    const source = pkg.xml(target).source;
    changed =
      apply(pkg, target, [
        ...attrEdits(source, "table", "ref", shift),
        ...attrEdits(source, "autoFilter", "ref", shift),
      ]) || changed;
  }
  return changed;
}

/** Workbook names may point at the shifted range (`Print_Area`, data ranges); shift the same rows. */
function shiftNames(pkg: OfficePackage, name: string, shift: RowShift) {
  const part = pkg.mainPart();
  const source = pkg.xml(part).source;
  const pattern = /(<definedName\b[^>]*>)([\s\S]*?)(<\/definedName>)/gu;
  const edits: Edit[] = [];
  for (const match of source.matchAll(pattern)) {
    const body = match[2] as string;
    const shifted = rewriteXmlFormula(body, (decoded) => shiftFormula(decoded, name, shift));
    if (shifted === body) continue;
    edits.push({
      start: match.index,
      end: match.index + match[0].length,
      value: `${match[1]}${shifted}${match[3]}`,
    });
  }
  return apply(pkg, part, edits);
}

/** Chart series address rows too; their caches are left stale because Excel recalculates on open. */
function shiftCharts(pkg: OfficePackage, name: string, shift: RowShift) {
  let changed = false;
  for (const part of pkg.names())
    if (/^xl\/charts\/[^/]+\.xml$/u.test(part)) {
      const source = pkg.xml(part).source;
      changed = apply(pkg, part, textEdits(source, "c:f", shift, name)) || changed;
    }
  return changed;
}

/**
 * Moves every row-addressed range after a loop expanded. Throws `office_template_unsupported` when a
 * reference cannot be rewritten, so a shifted-but-wrong file is never published.
 */
export function applyRowShift(
  pkg: OfficePackage,
  sheet: { part: string; name: string },
  shift: RowShift,
) {
  if (shift.produced === shift.count) return false;
  shiftSheet(pkg, sheet.part, sheet.name, shift);
  shiftOtherSheets(pkg, sheet.part, sheet.name, shift);
  shiftTables(pkg, sheet.part, shift);
  shiftNames(pkg, sheet.name, shift);
  shiftCharts(pkg, sheet.name, shift);
  return true;
}
