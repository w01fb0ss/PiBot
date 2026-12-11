import { describe, expect, it } from "vitest";
import { packArchive } from "../codecs/archive.ts";
import { OfficeError } from "../errors.ts";
import { OfficePackage } from "../ooxml/package.ts";
import { TemplateBudget } from "./budget.ts";
import { excelFill } from "./excel.ts";
import { applyRowShift, type RowShift, shiftFormula } from "./excel-ranges.ts";

const enc = new TextEncoder();

async function makeWorkbook(options: {
  sheetName: string;
  sheetXml: string;
  otherSheetName?: string;
  otherSheetXml?: string;
  definedNames?: string;
  chartXml?: string;
}) {
  const sheets = [
    `<sheet name="${options.sheetName.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" sheetId="1" r:id="rId1"/>`,
  ];
  const wbRels = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
  ];
  const files = new Map<string, Uint8Array>([
    [
      "[Content_Types].xml",
      enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
    ],
    [
      "_rels/.rels",
      enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    ],
    ["xl/worksheets/sheet1.xml", enc.encode(options.sheetXml)],
  ]);
  if (options.otherSheetName && options.otherSheetXml) {
    sheets.push(`<sheet name="${options.otherSheetName}" sheetId="2" r:id="rId2"/>`);
    wbRels.push(
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>',
    );
    files.set("xl/worksheets/sheet2.xml", enc.encode(options.otherSheetXml));
  }
  if (options.chartXml) {
    files.set("xl/charts/chart1.xml", enc.encode(options.chartXml));
  }
  const namesXml = options.definedNames
    ? `<definedNames>${options.definedNames}</definedNames>`
    : "";
  files.set(
    "xl/workbook.xml",
    enc.encode(
      `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.join("")}</sheets>${namesXml}</workbook>`,
    ),
  );
  files.set(
    "xl/_rels/workbook.xml.rels",
    enc.encode(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join("")}</Relationships>`,
    ),
  );
  return OfficePackage.open(packArchive(files));
}

describe("shiftFormula", () => {
  const shift: RowShift = { from: 2, count: 1, produced: 4 };

  it("shifts qualified references preceded by arithmetic operators", () => {
    expect(shiftFormula("=1+Summary!B5", "Summary", shift)).toBe("=1+Summary!B8");
    expect(shiftFormula("=Other!A1+Summary!B5", "Summary", shift)).toBe("=Other!A1+Summary!B8");
    expect(shiftFormula("=SUM(Sheet1!B2:B5)+Summary!B5", "Summary", shift)).toBe(
      "=SUM(Sheet1!B2:B5)+Summary!B8",
    );
  });

  it("handles quoted sheet names containing escaped apostrophes case-insensitively", () => {
    expect(shiftFormula("'Q1''s Data'!$B$2:$B$5", "Q1's Data", shift)).toBe(
      "'Q1''s Data'!$B$2:$B$8",
    );
    expect(shiftFormula("=1+'q1''s data'!B5", "Q1's Data", shift)).toBe("=1+'q1''s data'!B8");
  });

  it("ignores sheet-like text inside string literals and distinct sheet names sharing a suffix", () => {
    expect(shiftFormula('="Summary! note" & Summary!B5', "Summary", shift)).toBe(
      '="Summary! note" & Summary!B8',
    );
    expect(shiftFormula("=RawSummary!NamedRange+Summary!B5", "Summary", shift)).toBe(
      "=RawSummary!NamedRange+Summary!B8",
    );
    expect(shiftFormula("=Summary!A:B+'Q1''s Data'!$A:$B", "Summary", shift)).toBe(
      "=Summary!A:B+'Q1''s Data'!$A:$B",
    );
    expect(shiftFormula("=IFERROR(REF!B5,#REF!)+#DIV/0!", "REF", shift)).toBe(
      "=IFERROR(REF!B8,#REF!)+#DIV/0!",
    );
  });

  it("rejects 3-D, external, whole-row, and named references targeting the shifted sheet", () => {
    for (const formula of [
      "='Summary:End'!A1:A5",
      "=Summary:End!A1:A5",
      "=[1]Summary!A1",
      "='[Book.xlsx]Summary'!A1",
      "=Summary!2:5",
      "='Summary'!TotalAmount",
      "=SUMMARY!TotalAmount",
    ]) {
      expect(() => shiftFormula(formula, "Summary", shift)).toThrow(OfficeError);
    }
    expect(() => shiftFormula("='Q1''s Data'!2:5", "Q1's Data", shift)).toThrow(OfficeError);
  });
});

describe("applyRowShift worksheet formula rewriting", () => {
  const shift: RowShift = { from: 2, count: 1, produced: 4 };

  it("preserves functions, scientific notation, identifiers, table refs, and shifts cells before other-sheet refs", async () => {
    const sheetXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      "<sheetData>",
      '<row r="6">',
      '<c r="A6"><f>LOG10(B5)+LOG2(B5)+ATAN2(B5,C5)</f></c>',
      '<c r="B6"><f>ROUND(1E5+ITEM5+A1_TOTAL+YTD2+Table1[B5]+B5,0)</f></c>',
      '<c r="C6"><f>B5+Other!C5</f></c>',
      '<c r="D6"><f>IF(A5&gt;0,&quot;B5&quot;,B5)</f></c>',
      "</row>",
      "</sheetData>",
      "</worksheet>",
    ].join("");
    const otherSheetXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      "<sheetData>",
      '<row r="2">',
      '<c r="A2"><f>1+Summary!B5+LOG10(Summary!C5)</f></c>',
      "</row>",
      "</sheetData>",
      "</worksheet>",
    ].join("");

    const pkg = await makeWorkbook({
      sheetName: "Summary",
      sheetXml,
      otherSheetName: "Other",
      otherSheetXml,
    });
    applyRowShift(pkg, { part: "xl/worksheets/sheet1.xml", name: "Summary" }, shift);

    const own = pkg.xml("xl/worksheets/sheet1.xml").source;
    expect(own).toContain("<f>LOG10(B8)+LOG2(B8)+ATAN2(B8,C8)</f>");
    expect(own).toContain("<f>ROUND(1E5+ITEM5+A1_TOTAL+YTD2+Table1[B5]+B8,0)</f>");
    expect(own).toContain("<f>B8+Other!C5</f>");
    expect(own).toContain("<f>IF(A8&gt;0,&quot;B5&quot;,B8)</f>");

    const other = pkg.xml("xl/worksheets/sheet2.xml").source;
    expect(other).toContain("<f>1+Summary!B8+LOG10(Summary!C8)</f>");
  });

  it("rewrites XML-escaped definedNames and chart series formulas targeting the shifted sheet", async () => {
    const sheetXml =
      '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';
    const pkg = await makeWorkbook({
      sheetName: "Q1's Data",
      sheetXml,
      definedNames:
        '<definedName name="Series">&apos;Q1&apos;&apos;s Data&apos;!$B$2:$B$5</definedName>',
      chartXml:
        '<?xml version="1.0" encoding="UTF-8"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:f>1+&apos;Q1&apos;&apos;s Data&apos;!$B$5</c:f></c:chartSpace>',
    });
    applyRowShift(pkg, { part: "xl/worksheets/sheet1.xml", name: "Q1's Data" }, shift);

    expect(pkg.xml("xl/workbook.xml").source).toContain(
      "<definedName name=\"Series\">'Q1''s Data'!$B$2:$B$8</definedName>",
    );
    expect(pkg.xml("xl/charts/chart1.xml").source).toContain("<c:f>1+'Q1''s Data'!$B$8</c:f>");
  });
});

describe("excelFill loop replication formula shifting", () => {
  it("preserves function names, scientific notation, identifiers, and sheet names like Q2! or FY2!", async () => {
    const sheetXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      "<sheetData>",
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c></row>',
      '<row r="2">',
      '<c r="A2" t="inlineStr"><is><t>{{#each items}}{{name}}{{/each}}</t></is></c>',
      '<c r="B2" t="inlineStr"><is><t>{{qty}}</t></is></c>',
      "<c r=\"C2\"><f>LOG10(B2)+ATAN2(B2,1E2)+Q2!B2+'FY2'!$C$2+ITEM2</f></c>",
      "</row>",
      '<row r="3">',
      '<c r="C3"><f>SUM(C2:C2)+Other!C3</f></c>',
      '<c r="D3"><f>LOG10(C3)</f></c>',
      "</row>",
      "</sheetData>",
      "</worksheet>",
    ].join("");

    const pkg = await makeWorkbook({ sheetName: "Report", sheetXml });
    excelFill(
      pkg,
      {
        items: [
          { name: "Alpha", qty: 10 },
          { name: "Beta", qty: 20 },
          { name: "Gamma", qty: 30 },
        ],
      },
      new TemplateBudget(),
    );

    const out = pkg.xml("xl/worksheets/sheet1.xml").source;
    expect(out).toContain("<f>LOG10(B2)+ATAN2(B2,1E2)+Q2!B2+'FY2'!$C$2+ITEM2</f>");
    expect(out).toContain("<f>LOG10(B3)+ATAN2(B3,1E2)+Q2!B3+'FY2'!$C$2+ITEM2</f>");
    expect(out).toContain("<f>LOG10(B4)+ATAN2(B4,1E2)+Q2!B4+'FY2'!$C$2+ITEM2</f>");
    expect(out).toContain("<f>SUM(C2:C4)+Other!C3</f>");
    expect(out).toContain("<f>LOG10(C5)</f>");
  });
});
