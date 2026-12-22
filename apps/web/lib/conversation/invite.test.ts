import { describe, expect, it } from "vitest";
import { findOpenInvite, hasInvitedToday, isInviteDue, listInvites, pickInviteTime, type InviteTiming } from "@repo/shared/logic/invite";
import { isSameLogicalDay } from "@repo/shared/logic/day-rollover";
import { getJstParts } from "@repo/shared/logic/jst";

const jst = (value: string) => new Date(`${value}+09:00`);
const event = (over: Record<string, unknown> = {}, deleted = false) => ({
  id: "i", kind: "system", deleted,
  payload: {
    type: "invite", participants: ["a", "b"], wish: "空を見る", timing: "any", status: "waiting",
    invitedAt: jst("2026-12-23T06:00:00").toISOString(),
    scheduledAt: jst("2026-12-23T21:40:00").toISOString(),
    ...over,
  },
});

describe("1日の区切り", () => {
  it("設定した時刻で日付が変わる", () => {
    const night = jst("2026-12-22T23:00:00");
    expect(isSameLogicalDay(night, jst("2026-12-23T04:59:59"), "05:00")).toBe(true);
    expect(isSameLogicalDay(night, jst("2026-12-23T05:00:00"), "05:00")).toBe(false);
    expect(isSameLogicalDay(night, jst("2026-12-23T00:00:00"), "00:00")).toBe(false);
  });

  it("今日置いた誘いだけを数え、ほかのイベントは数えない", () => {
    const now = jst("2026-12-23T08:00:00");
    const invited = (...events: Parameters<typeof listInvites>[0]) => hasInvitedToday(listInvites(events), now, "05:00");
    expect(invited(event())).toBe(true);
    expect(invited(event({}, true))).toBe(false);
    expect(invited(event({ invitedAt: jst("2026-12-23T04:00:00").toISOString() }))).toBe(false);
    expect(invited({ id: "x", kind: "system", payload: { type: "relation_transition" } })).toBe(false);
  });
});

describe("誘いの状態", () => {
  const [waiting] = listInvites([event()]);
  const running = { ...waiting, status: "running" as const, startedAt: jst("2026-12-24T09:00:00").toISOString() };

  it("会う時刻が来るまでは会話を作らない", () => {
    expect(isInviteDue(waiting, jst("2026-12-23T21:39:59"))).toBe(false);
    expect(isInviteDue(waiting, jst("2026-12-23T21:40:00"))).toBe(true);
    expect(isInviteDue({ ...waiting, status: "done" }, jst("2026-12-24T09:00:00"))).toBe(false);
  });

  it("作っている最中は重ねて作らず、途中で止まったものは後でやり直す", () => {
    expect(isInviteDue(running, jst("2026-12-24T09:04:00"))).toBe(false);
    expect(isInviteDue(running, jst("2026-12-24T09:06:00"))).toBe(true);
  });

  it("会い終わるまで、次の誘いは置けない", () => {
    expect(findOpenInvite([running])).toBe(running);
    expect(findOpenInvite([{ ...waiting, status: "done" }, { ...waiting, status: "cancelled" }])).toBeNull();
  });
});

describe("会う時刻", () => {
  const nightOwl = { baseBedtime: "02:00", baseWakeTime: "08:00" };
  const earlyBird = { baseBedtime: "22:00", baseWakeTime: "05:00" };
  const now = jst("2026-12-23T10:00:00");
  /** 乱数を端から端まで動かし、選ばれうる時刻をすべて調べる */
  const all = (timing: InviteTiming, profiles: Parameters<typeof pickInviteTime>[0]["sleepProfiles"], at = now) =>
    Array.from({ length: 400 }, (_, i) => pickInviteTime({ now: at, sleepProfiles: profiles, timing, random: () => i / 400 }));

  it("おまかせは、30分以上あけて18時間以内。2人が寝ている時間とその前後は避ける", () => {
    for (const date of all("any", [nightOwl, earlyBird])) {
      const minutes = (date!.getTime() - now.getTime()) / 60_000;
      expect(minutes).toBeGreaterThanOrEqual(30);
      expect(minutes).toBeLessThanOrEqual(18 * 60);
      const { hour } = getJstParts(date!);
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(date!.getTime()).toBeLessThan(jst("2026-12-23T21:00:00").getTime());
    }
  });

  it("夜の指定では、早寝の子が寝る前に会う", () => {
    for (const date of all("night", [nightOwl, earlyBird])) {
      expect(date!.getTime()).toBeGreaterThanOrEqual(jst("2026-12-23T20:00:00").getTime());
      expect(date!.getTime()).toBeLessThan(jst("2026-12-23T21:00:00").getTime());
    }
  });

  it("今日のその時間帯が過ぎていれば、次の日に会う", () => {
    for (const date of all("morning", [nightOwl, earlyBird], jst("2026-12-23T12:00:00"))) {
      expect(getJstParts(date!)).toMatchObject({ day: 24 });
      expect([9, 10]).toContain(getJstParts(date!).hour);
    }
  });

  it("睡眠のずれを避けると候補がないときは、基準の時刻まで広げる", () => {
    const lateRiser = { baseBedtime: "03:00", baseWakeTime: "10:30" };
    const date = pickInviteTime({ now, sleepProfiles: [lateRiser, earlyBird], timing: "morning" });
    expect(getJstParts(date!)).toMatchObject({ hour: 10 });
  });

  it("2人とも起きている時間がなければ null を返す", () => {
    expect(pickInviteTime({ now, sleepProfiles: [{ baseBedtime: "19:00", baseWakeTime: "07:00" }, nightOwl], timing: "night" })).toBeNull();
  });

  it("睡眠の設定がない住人は、いつでも会える", () => {
    expect(pickInviteTime({ now, sleepProfiles: [null, {}], timing: "night" })).not.toBeNull();
  });
});
