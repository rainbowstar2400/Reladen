import { describe, expect, it } from "vitest";
import { hasInvitedToday, inviteDateKey } from "@repo/shared/logic/invite";

describe("誘える回数", () => {
  it("日本時間の0時で日付が変わる", () => {
    expect(inviteDateKey(new Date("2026-12-22T14:59:59Z"))).toBe("2026-12-22");
    expect(inviteDateKey(new Date("2026-12-22T15:00:00Z"))).toBe("2026-12-23");
  });

  it("今日の誘いだけを数え、削除済みの会話は数えない", () => {
    const now = new Date("2026-12-22T15:00:00Z");
    const event = (date: string, deleted = false) => ({ kind: "conversation", deleted, payload: { invite: { date } } });
    expect(hasInvitedToday([event("2026-12-22"), { kind: "conversation", payload: {} }], now)).toBe(false);
    expect(hasInvitedToday([event("2026-12-23", true)], now)).toBe(false);
    expect(hasInvitedToday([event("2026-12-23")], now)).toBe(true);
  });
});
