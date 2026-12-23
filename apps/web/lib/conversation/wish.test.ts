import { describe, expect, it } from "vitest";
import {
  hasWishedToday, isWishDue, listWishes, nothingRevealedAt, pickWishTime, previewWishTime, wishOutcome, wishProbability, type WishTiming,
} from "@repo/shared/logic/wish";
import { isSameLogicalDay, nextRollover } from "@repo/shared/logic/day-rollover";
import { getJstParts } from "@repo/shared/logic/jst";

const jst = (value: string) => new Date(`${value}+09:00`);
const event = (over: Record<string, unknown> = {}, deleted = false) => ({
  id: "w", kind: "system", deleted,
  payload: {
    type: "wish", participants: ["a", "b"], names: ["A", "B"], text: "空を見てほしい", timing: "any",
    status: "waiting", willHappen: true,
    wishedAt: jst("2026-12-23T06:00:00").toISOString(),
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

  it("次に切り替わる時刻を返す", () => {
    expect(nextRollover(jst("2026-12-22T23:00:00"), "05:00")).toEqual(jst("2026-12-23T05:00:00"));
    expect(nextRollover(jst("2026-12-23T04:59:59"), "05:00")).toEqual(jst("2026-12-23T05:00:00"));
    expect(nextRollover(jst("2026-12-23T05:00:00"), "05:00")).toEqual(jst("2026-12-24T05:00:00"));
    expect(nextRollover(jst("2026-12-23T05:00:00"), "00:00")).toEqual(jst("2026-12-24T00:00:00"));
  });

  it("今日書いた願い事だけを数え、ほかのイベントは数えない", () => {
    const now = jst("2026-12-23T08:00:00");
    const wished = (...events: Parameters<typeof listWishes>[0]) => hasWishedToday(listWishes(events), now, "05:00");
    expect(wished(event())).toBe(true);
    expect(wished(event({}, true))).toBe(false);
    expect(wished(event({ wishedAt: jst("2026-12-23T04:00:00").toISOString() }))).toBe(false);
    expect(wished({ id: "x", kind: "system", payload: { type: "relation_transition" } })).toBe(false);
  });
});

describe("願い事の結果", () => {
  const [happening] = listWishes([event()]);
  const [none] = listWishes([event({ willHappen: false })]);
  const before = jst("2026-12-23T21:39:59");
  const after = jst("2026-12-23T21:40:00");

  it("起こる願い事だけ、時刻が来たら会話を作る", () => {
    expect(isWishDue(happening, before)).toBe(false);
    expect(isWishDue(happening, after)).toBe(true);
    expect(isWishDue(none, after)).toBe(false);
    expect(isWishDue({ ...happening, status: "done" }, after)).toBe(false);
  });

  it("作っている最中は重ねて作らず、途中で止まったものは後でやり直す", () => {
    const running = { ...happening, status: "running" as const, startedAt: jst("2026-12-24T09:00:00").toISOString() };
    expect(isWishDue(running, jst("2026-12-24T09:04:00"))).toBe(false);
    expect(isWishDue(running, jst("2026-12-24T09:06:00"))).toBe(true);
  });

  it("結果が出るまでは、起こるかどうかを区別できない", () => {
    expect(wishOutcome(happening, before)).toBe("waiting");
    expect(wishOutcome(none, before)).toBe("waiting");
    expect(wishOutcome(none, after)).toBe("nothing");
    expect(wishOutcome(happening, after)).toBe("waiting");
    expect(wishOutcome({ ...happening, status: "done" }, after)).toBe("happened");
    expect(wishOutcome({ ...happening, status: "cancelled" }, before)).toBe("nothing");
  });

  it("起こらなかったことは、次の日になってから分かる", () => {
    const now = jst("2026-12-23T10:00:00");
    expect(nothingRevealedAt(now, jst("2026-12-23T12:00:00"), "05:00")).toEqual(jst("2026-12-24T05:00:00"));
    expect(nothingRevealedAt(now, jst("2026-12-24T08:00:00"), "05:00")).toEqual(jst("2026-12-24T08:00:00"));
  });
});

describe("起こる確率", () => {
  const base = {
    text: "並んで空を見てほしい",
    residents: [{ interests: [], sociability: 3 }, { interests: [], sociability: 3 }] as Parameters<typeof wishProbability>[0]["residents"],
    relationType: "friend",
    favors: [40, 40] as [number, number],
  };

  it("ふつうの友達どうしなら、6割を少し超える", () => {
    expect(wishProbability(base)).toBeCloseTo(0.65);
  });

  it("仲のよさ・社交性・好きなものが入っているかで上下する", () => {
    const p = wishProbability(base);
    expect(wishProbability({ ...base, relationType: "none" })).toBeLessThan(p);
    expect(wishProbability({ ...base, relationType: "best_friend" })).toBeGreaterThan(p);
    expect(wishProbability({ ...base, favors: [80, 60] })).toBeGreaterThan(p);
    expect(wishProbability({ ...base, residents: [{ interests: ["空"], sociability: 3 }, base.residents[1]] })).toBeGreaterThan(p);
    expect(wishProbability({ ...base, residents: [{ interests: [], sociability: 1 }, base.residents[1]] })).toBeLessThan(p);
  });

  it("どんな2人でも、必ず起こることも、絶対に起こらないこともない", () => {
    const best = { interests: ["空"], sociability: 5 };
    const worst = { interests: [], sociability: 1 };
    expect(wishProbability({ ...base, relationType: "lover", favors: [100, 100], residents: [best, best] })).toBe(0.85);
    expect(wishProbability({ ...base, relationType: "none", favors: [0, 0], residents: [worst, worst] })).toBeGreaterThanOrEqual(0.3);
  });
});

describe("起こる時刻", () => {
  const nightOwl = { baseBedtime: "02:00", baseWakeTime: "08:00" };
  const earlyBird = { baseBedtime: "22:00", baseWakeTime: "05:00" };
  const now = jst("2026-12-23T10:00:00");
  /** 乱数を端から端まで動かし、選ばれうる時刻をすべて調べる */
  const all = (timing: WishTiming, profiles: Parameters<typeof pickWishTime>[0]["sleepProfiles"], at = now) =>
    Array.from({ length: 400 }, (_, i) => pickWishTime({ now: at, sleepProfiles: profiles, timing, random: () => i / 400 }));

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

  it("夜の指定では、早寝の子が寝る前になる", () => {
    for (const date of all("night", [nightOwl, earlyBird])) {
      expect(date!.getTime()).toBeGreaterThanOrEqual(jst("2026-12-23T20:00:00").getTime());
      expect(date!.getTime()).toBeLessThan(jst("2026-12-23T21:00:00").getTime());
    }
  });

  it("今日のその時間帯が過ぎていれば、次の日になる", () => {
    for (const date of all("morning", [nightOwl, earlyBird], jst("2026-12-23T12:00:00"))) {
      expect(getJstParts(date!)).toMatchObject({ day: 24 });
      expect([9, 10]).toContain(getJstParts(date!).hour);
    }
  });

  it("睡眠のずれを避けると候補がないときは、基準の時刻まで広げる", () => {
    const lateRiser = { baseBedtime: "03:00", baseWakeTime: "10:30" };
    const date = pickWishTime({ now, sleepProfiles: [lateRiser, earlyBird], timing: "morning" });
    expect(getJstParts(date!)).toMatchObject({ hour: 10 });
  });

  it("2人とも起きている時間がなければ null を返す", () => {
    expect(pickWishTime({ now, sleepProfiles: [{ baseBedtime: "19:00", baseWakeTime: "07:00" }, nightOwl], timing: "night" })).toBeNull();
  });

  it("睡眠の設定がない住人は、いつでもよい", () => {
    expect(pickWishTime({ now, sleepProfiles: [null, {}], timing: "night" })).not.toBeNull();
  });
});

describe("試し見の時刻", () => {
  const now = jst("2026-12-23T18:10:00");
  it("今がその時間帯なら今、そうでなければ、いちばん近い過去のその時間帯にする", () => {
    expect(previewWishTime(now, "any")).toEqual(now);
    expect(previewWishTime(now, "evening")).toEqual(now);
    expect(getJstParts(previewWishTime(now, "night"))).toMatchObject({ day: 22, hour: 21 });
    expect(getJstParts(previewWishTime(now, "noon"))).toMatchObject({ day: 23, hour: 13 });
  });
});
