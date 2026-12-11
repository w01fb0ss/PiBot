import { RpcError } from "@pibot/browser-contract/full";
import { describe, expect, it } from "vitest";
import { matchTarget, snapshotCandidates } from "./browser-target.ts";

describe("snapshotCandidates", () => {
  it("parses Bot browser lines and ignores non-interactive lines whose text mentions [ref=...]", () => {
    const tree = [
      '  - heading "Overview" [level=1]',
      '  - StaticText "See [ref=e1] for details"',
      '  - button "Save" [ref=e5] disabled',
      '  - button "Say \\"Hi\\"" [ref=e6]',
      '  - textbox [ref=e7] value="hello [ref=e99]"',
      '- clickable "Open menu" [ref=e8]',
    ].join("\n");

    expect(snapshotCandidates(tree)).toEqual([
      { role: "button", name: "Save", ref: "e5", line: '- button "Save" [ref=e5] disabled' },
      { role: "button", name: 'Say "Hi"', ref: "e6", line: '- button "Say \\"Hi\\"" [ref=e6]' },
      {
        role: "textbox",
        name: "",
        ref: "e7",
        line: '- textbox [ref=e7] value="hello [ref=e99]"',
      },
      { role: "clickable", name: "Open menu", ref: "e8", line: '- clickable "Open menu" [ref=e8]' },
    ]);
  });

  it("preserves raw quotes, backslashes, and trailing refs in extension snapshot lines", () => {
    const tree = [
      'button "Search "Pi Bot"" [ref=e12]',
      'link "C:\\Users\\demo\\" [ref=e9]',
      'link "C:\\new\\tab" [ref=e10]',
      'link "Fix "[ref=e1]" parser" [disabled] [ref=e42]',
      'checkbox "Agree" [checked disabled] [ref=e15]',
      'textbox "" [ref=e3]',
    ].join("\r\n");

    expect(snapshotCandidates(tree)).toEqual([
      {
        role: "button",
        name: 'Search "Pi Bot"',
        ref: "e12",
        line: 'button "Search "Pi Bot"" [ref=e12]',
      },
      {
        role: "link",
        name: "C:\\Users\\demo\\",
        ref: "e9",
        line: 'link "C:\\Users\\demo\\" [ref=e9]',
      },
      {
        role: "link",
        name: "C:\\new\\tab",
        ref: "e10",
        line: 'link "C:\\new\\tab" [ref=e10]',
      },
      {
        role: "link",
        name: 'Fix "[ref=e1]" parser',
        ref: "e42",
        line: 'link "Fix "[ref=e1]" parser" [disabled] [ref=e42]',
      },
      {
        role: "checkbox",
        name: "Agree",
        ref: "e15",
        line: 'checkbox "Agree" [checked disabled] [ref=e15]',
      },
      { role: "textbox", name: "", ref: "e3", line: 'textbox "" [ref=e3]' },
    ]);
  });
});

describe("matchTarget", () => {
  it("treats text-entry roles interchangeably and prefers exact names over containment", () => {
    const candidates = snapshotCandidates(
      [
        'spinbutton "Enter code" [ref=e1]',
        'searchbox "Search docs" [ref=e2]',
        'button "Save" [ref=e3]',
        'button "Save as draft" [ref=e4]',
      ].join("\n"),
    );

    expect(matchTarget(candidates, { role: "textbox", name: "Enter code" })).toBe("e1");
    expect(matchTarget(candidates, { role: "textarea", name: "Search" })).toBe("e2");
    expect(matchTarget(candidates, { role: "button", name: "  save  " })).toBe("e3");
  });

  it("ignores whitespace-only name/text filters and suggests matches on any target word", () => {
    const candidates = snapshotCandidates(
      ['button "" [ref=e1]', 'button "Save" [ref=e2]', 'button "Cancel" [ref=e3]'].join("\n"),
    );

    // Whitespace-only name must not lock onto the unnamed button `e1`.
    let err: unknown;
    try {
      matchTarget(candidates, { role: "button", name: "   " });
    } catch (caught) {
      err = caught;
    }
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).message).toBe("browser_target_ambiguous");

    // Multi-word miss should still surface candidates sharing a non-first word ("Save").
    err = undefined;
    try {
      matchTarget(candidates, { role: "button", name: "Primary Save" });
    } catch (caught) {
      err = caught;
    }
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).message).toBe("browser_target_not_found");
    expect((err as RpcError).data).toEqual({ candidates: ['button "Save" [ref=e2]'] });
  });
});
