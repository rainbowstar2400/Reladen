import { describe, expect, it } from "vitest";
import { buildReplyPrompt, buildThemePrompt } from "@repo/shared/gpt/prompts/consult-prompt";
import { arrangeConsultChoices, pickConsultMaterial } from "@repo/shared/logic/consult";

const base = {
  interests: ["星"],
  notes: { topics: { 星: "きれいなものが好き" }, people: [{ id: "a", note: "放っておけない" }, { id: "gone", note: "" }] },
  nameMap: new Map([["a", "碧"]]),
  conversations: [{ partnerName: "碧", topics: ["手袋を片方なくした"], summary: "ポケットを借りた" }],
  recentSeeds: [] as string[],
};
const pickAll = (params: typeof base) =>
  new Map(Array.from({ length: 300 }, () => pickConsultMaterial(params)).map((m) => [m?.seed, m]));

describe("pickConsultMaterial", () => {
  it("書かれていること・人・最近の会話から選び、いない住人は出さない", () => {
    const picked = pickAll(base);
    expect([...picked.keys()].sort()).toEqual(["手袋を片方なくした", "星", "碧のこと"].sort());
    expect(picked.get("手袋を片方なくした")?.detail).toContain("ポケットを借りた");
    expect(picked.get("碧のこと")?.detail).toContain("放っておけない");
  });

  it("人を種にするときは、今の関係も伝える", () => {
    const picked = pickAll({ ...base, relationMap: new Map([["a", "友達"]]) } as typeof base);
    expect(picked.get("碧のこと")?.detail).toContain("今の関係: 友達");
  });

  it("最近の相談と同じ種は選ばない。何も残らなければ null", () => {
    expect([...pickAll({ ...base, recentSeeds: ["星", "碧のこと"] }).keys()]).toEqual(["手袋を片方なくした"]);
    expect(pickConsultMaterial({ ...base, recentSeeds: ["星", "碧のこと", "手袋を片方なくした"] })).toBeNull();
  });
});

describe("相談のプロンプト", () => {
  const character = { name: "彩花", firstPerson: "私", traits: {}, notes: { about: "本心は笑ってごまかす" } };

  it("背景は本人に説明させず、答えられる質問で終わらせる", () => {
    const { system, user } = buildThemePrompt({ character, trustBandTone: "好意的", material: { label: "虹", detail: "見逃した" }, now: "12月24日（冬）の夜" });
    expect(user).toContain("書き手だけが知っている背景。本人は口にしない");
    expect(user).toContain("一人称: 「私」");
    expect(user).toContain("今: 12月24日（冬）の夜");
    expect(user).toContain("話の種: 虹\n見逃した");
    expect(system).toContain("管理人が答えられる質問を1つだけ");
    expect(system).toContain("名前では呼ばない");
    expect(system).toContain("住人の口調・語尾・一人称をうつさない");
  });

  it("ほかの住人は、決めてある呼び方で呼ばせる", () => {
    const { user } = buildThemePrompt({
      character: { ...character, calls: [{ name: "志音", call: "志音" }] }, trustBandTone: "", material: { label: "x" }, now: "",
    });
    expect(user).toContain("必ずこの通りに呼ぶ）: 志音のことは「志音」");
  });

  it("告白・別れの相談では、何を迷っているかを伝えさせる", () => {
    const { system } = buildThemePrompt({ character, trustBandTone: "好意的", material: { label: "告白" }, isTransition: true, now: "" });
    expect(system).toContain("何を迷っているのかは、管理人に伝わるように言います");
  });

  it("返事では、続きを約束させない", () => {
    const { system } = buildReplyPrompt({ character, trustBandTone: "好意的", consultContent: "x", selectedChoiceLabel: "y" });
    expect(system).toContain("続きを約束しない");
  });
});

describe("arrangeConsultChoices", () => {
  const make = (...values: ("positive" | "neutral" | "negative")[]) =>
    values.map((favorability, i) => ({ id: "x", label: `返事${i}`, favorability }));

  it("並びを混ぜて番号を振り直し、響き方は返事と一緒に動かす", () => {
    const orders = [0.9, 0.1, 0.5];
    expect(arrangeConsultChoices(make("positive", "neutral", "negative"), () => orders.shift() ?? 0)).toEqual([
      { id: "c1", label: "返事1", favorability: "neutral" },
      { id: "c2", label: "返事2", favorability: "negative" },
      { id: "c3", label: "返事0", favorability: "positive" },
    ]);
  });

  it("全部が嬉しい、または全部が嬉しくないときは、決めておかない", () => {
    for (const choices of [make("positive", "positive", "positive"), make("neutral", "negative", "neutral")]) {
      expect(arrangeConsultChoices(choices).every((c) => !("favorability" in c))).toBe(true);
    }
  });
});
