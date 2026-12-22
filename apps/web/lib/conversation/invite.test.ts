import { describe, expect, it } from "vitest";
import { hasInvitedToday } from "@repo/shared/logic/invite";
import { isSameLogicalDay } from "@repo/shared/logic/day-rollover";

const jst = (value: string) => new Date(`${value}+09:00`);

describe("1日の区切り", () => {
  it("設定した時刻で日付が変わる", () => {
    const night = jst("2026-12-22T23:00:00");
    expect(isSameLogicalDay(night, jst("2026-12-23T04:59:59"), "05:00")).toBe(true);
    expect(isSameLogicalDay(night, jst("2026-12-23T05:00:00"), "05:00")).toBe(false);
    expect(isSameLogicalDay(night, jst("2026-12-23T00:00:00"), "00:00")).toBe(false);
    expect(isSameLogicalDay(jst("2026-12-22T05:00:00"), night, "05:00")).toBe(true);
  });

  it("今日の誘いだけを数え、削除済みの会話や普通の会話は数えない", () => {
    const now = jst("2026-12-23T08:00:00");
    const event = (at: string, deleted = false) => ({
      kind: "conversation", deleted, payload: { invite: { invitedAt: jst(at).toISOString() } },
    });
    expect(hasInvitedToday([event("2026-12-23T04:00:00"), { kind: "conversation", payload: {} }], now, "05:00")).toBe(false);
    expect(hasInvitedToday([event("2026-12-23T06:00:00", true)], now, "05:00")).toBe(false);
    expect(hasInvitedToday([event("2026-12-23T06:00:00")], now, "05:00")).toBe(true);
  });
});
