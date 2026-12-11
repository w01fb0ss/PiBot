// Strict-mode providers and gateways can force models to populate every optional property on flat
// tool schemas (2026-12-08, gpt-6.2-sol on openai-responses: office_inspect / office_read sent
// invented 64-hex expectedRevision, wordReview "bookmarks", slide 1, sheet 0 on an .xlsx file).
// Before validation, drop null/blank placeholders and format-incompatible optional filters on
// read-only calls. Write tools (office_edit, office_template_fill, office_convert, and
// office_render exporting to outputPath) keep their expectedRevision optimistic lock untouched.

type Args = Record<string, unknown>;
type Format = "docx" | "xlsx" | "pptx";

const OFFICE_TOOLS = new Set([
  "office_inspect",
  "office_read",
  "office_create",
  "office_edit",
  "office_preview",
  "office_validate",
  "office_render",
  "office_capabilities",
  "office_template_fields",
  "office_template_fill",
  "office_convert",
]);

const READ_ONLY_OFFICE_TOOLS = new Set([
  "office_inspect",
  "office_read",
  "office_preview",
  "office_validate",
  "office_template_fields",
]);

const COLLECTIONS_BY_FORMAT: Record<Format, ReadonlySet<string>> = {
  docx: new Set([
    "heading",
    "bookmark",
    "word_table",
    "image",
    "section",
    "header_footer",
    "problem",
  ]),
  xlsx: new Set([
    "sheet",
    "excel_table",
    "defined_name",
    "formula",
    "pivot_table",
    "validation",
    "chart",
    "image",
    "problem",
  ]),
  pptx: new Set(["master", "layout", "slide", "shape", "smartart", "notes", "image", "problem"]),
};

const REVISION_HEX = /^[a-f0-9]{64}$/;
const REPEATED_HEX = /^([a-f0-9])\1{63}$/;
// SHA-256 of "" — a common placeholder when a strict schema forces a 64-hex hash.
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const blankString = (value: unknown) => typeof value === "string" && !value.trim();

function without(args: Args, drop: (key: string, value: unknown) => boolean): Args {
  let changed = false;
  const kept: Args = {};
  for (const [key, value] of Object.entries(args)) {
    if (drop(key, value)) changed = true;
    else kept[key] = value;
  }
  return changed ? kept : args;
}

function officeExtension(path: unknown): Format | undefined {
  if (typeof path !== "string") return undefined;
  const match = /\.([a-z0-9]+)$/i.exec(path.trim());
  const ext = match?.[1]?.toLowerCase();
  return ext === "docx" || ext === "xlsx" || ext === "pptx" ? ext : undefined;
}

function isPlaceholderReadRevision(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || !REVISION_HEX.test(trimmed)) return true;
  return REPEATED_HEX.test(trimmed) || trimmed === EMPTY_SHA256;
}

function normalizeCollection(format: Format | undefined, value: unknown): boolean {
  return (
    format !== undefined && typeof value === "string" && !COLLECTIONS_BY_FORMAT[format].has(value)
  );
}

/** True for the eleven local office_* tool names. */
export function isOfficeToolName(tool: string): boolean {
  return OFFICE_TOOLS.has(tool);
}

/**
 * Drops strict-mode placeholder fields from office_* arguments without relaxing write-path
 * expectedRevision checks; other tools pass through unchanged.
 */
export function normalizeOfficeInput(tool: string, input: unknown): unknown {
  if (!OFFICE_TOOLS.has(tool)) return input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const args = input as Args;

  if (tool === "office_edit" || tool === "office_template_fill") {
    return without(
      args,
      (key, value) =>
        (key === "outputPath" && (value === null || blankString(value))) ||
        (key === "acceptValidationErrors" && value === null),
    );
  }
  if (tool === "office_create") {
    return without(args, (key, value) => key === "acceptValidationErrors" && value === null);
  }
  if (tool === "office_convert") {
    return without(
      args,
      (key, value) =>
        (key === "outputPath" || key === "expectedRevision") &&
        (value === null || blankString(value)),
    );
  }
  if (tool === "office_capabilities") {
    return without(
      args,
      (key, value) => key === "format" && (value === null || blankString(value)),
    );
  }

  const format = officeExtension(args.path);
  if (tool === "office_render") {
    const hasOutputPath =
      args.outputPath !== undefined && args.outputPath !== null && !blankString(args.outputPath);
    return without(args, (key, value) => {
      if (key === "path" || key === "pages") return false;
      if (key === "outputPath") return value === null || blankString(value);
      if (key === "expectedRevision") {
        return hasOutputPath
          ? value === null || blankString(value)
          : isPlaceholderReadRevision(value);
      }
      if (key === "review") {
        return value === null || (format !== undefined && format !== "pptx" && value === true);
      }
      return value === null;
    });
  }

  if (!READ_ONLY_OFFICE_TOOLS.has(tool)) return input;

  const section =
    tool === "office_read" && typeof args.section === "string" && args.section.trim()
      ? args.section
      : undefined;
  // On DOCX, strict-mode padding fills slide/sheet alongside section="content" and wordReview;
  // preserve wordReview when called intentionally without cross-format padding or structure mode.
  const docxPaddedContent =
    tool === "office_read" &&
    format === "docx" &&
    section === "content" &&
    (args.slide !== undefined || args.sheet !== undefined);

  return without(args, (key, value) => {
    if (key === "path") return false;
    if (value === null) return true;
    if (key === "expectedRevision")
      // Reading on from an offset relies on it: a wrong one must be refused, not ignored.
      return typeof args.offset === "number" && args.offset > 0
        ? blankString(value)
        : isPlaceholderReadRevision(value);
    if ((key === "section" || key === "wordReview" || key === "collection") && blankString(value))
      return true;
    if (tool === "office_inspect") {
      if (key === "slide" && format !== undefined && format !== "pptx") return true;
      if (key === "sheet" && format !== undefined && format !== "xlsx") return true;
      if (key === "collection") return normalizeCollection(format, value);
    } else if (tool === "office_read") {
      if (key === "wordReview") {
        if (format !== undefined && format !== "docx") return true;
        if (section === "structure" || docxPaddedContent) return true;
      }
      if (key === "slide" && format !== undefined && format !== "pptx") return true;
      if (key === "sheet" && format !== undefined && format !== "xlsx") return true;
      if (key === "collection") {
        if (section !== "structure") return true;
        return normalizeCollection(format, value);
      }
    } else if (tool === "office_preview") {
      if (key === "sheet" && format !== undefined && format !== "xlsx") return true;
    }
    return false;
  });
}
