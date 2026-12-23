import { describe, expect, it } from "vitest";
import { ABOUT_MAX_LENGTH, parseProfileNotes } from "@repo/shared/types/profile-notes";

describe("parseProfileNotes", () => {
  it("未設定や壊れた値は、ないものとして扱う", () => {
    expect(parseProfileNotes(null)).toEqual({});
    expect(parseProfileNotes(undefined)).toEqual({});
    expect(parseProfileNotes("文字列")).toEqual({});
    expect(parseProfileNotes({ about: "あ".repeat(ABOUT_MAX_LENGTH + 1) })).toEqual({});
  });

  it("書いた内容を保つ", () => {
    const notes = { about: "x", traits: { empathy: "y" }, topics: { 旅: "z" }, people: [] };
    expect(parseProfileNotes(notes)).toEqual(notes);
  });
});
