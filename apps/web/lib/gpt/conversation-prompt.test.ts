import { describe, expect, it } from "vitest";
import {
  buildUserPrompt,
  systemPromptConversation,
  type PromptInput,
} from "@repo/shared/gpt/prompts/conversation-prompt";

const A_ID = "11111111-1111-4111-8111-111111111111";
const B_ID = "22222222-2222-4222-8222-222222222222";

function createInput(): PromptInput {
  return {
    characters: [
      {
        id: A_ID,
        name: "A",
        traits: {},
        interests: ["料理"],
      },
      {
        id: B_ID,
        name: "B",
        traits: {},
        interests: ["映画"],
      },
    ],
    relation: {
      type: "friend",
      feelingAtoB: { label: "curious", score: 40 },
      feelingBtoA: { label: "maybe_like", score: 55 },
    },
    structure: {
      initiatorId: A_ID,
      initiatorName: "A",
      responderId: B_ID,
      responderName: "B",
      initiatorStance: "agreeable",
      responderStance: "agreeable",
      temperature: "neutral",
      initiatorTurnLength: "1文",
      responderTurnLength: "1文",
    },
    topic: {
      source: "small_talk",
      label: "雑談",
      detail: "日常の一言",
    },
    environment: { timeOfDay: "昼", weather: "晴れ" },
    gameDate: "3月20日",
    recentSnippets: [],
    previousMemory: null,
    threadId: "33333333-3333-4333-8333-333333333333",
    situation: "昼休みの廊下で同時に足を止め、目が合った",
  };
}

describe("conversation-prompt", () => {
  it("system prompt に 長さをそろえない / 40文字上限の指示を含む", () => {
    expect(systemPromptConversation).toContain("長さはそろえず");
    expect(systemPromptConversation).toContain("40文字");
  });

  it("user prompt に定量指示とシチュエーション設定を含む", () => {
    const prompt = buildUserPrompt(createInput());

    expect(prompt).toContain("1発話は40文字を超えないこと。長さをそろえない");
    expect(prompt).toContain("話題が一段落したら自然に終える");
    expect(prompt).toContain("シチュエーション: 昼休みの廊下で同時に足を止め、目が合った");
  });

  it("職業と興味を登場人物の情報に含める", () => {
    const input = createInput();
    input.characters[0].occupation = "パン職人";
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("職業: パン職人");
    expect(prompt).toContain("興味: 料理");
    expect(prompt).toContain("興味: 映画");
  });

  it("前回の続きでなければ、前回の話題を繰り返さないよう指示する", () => {
    const input = createInput();
    input.previousMemory = {
      summary: "猫の話をした", topicsCovered: ["猫"], unresolvedThreads: ["続き"], knowledgeGained: [],
    };
    const instruction = "前回話した話題を繰り返さないこと";
    expect(buildUserPrompt(input)).toContain(instruction);

    input.topic = { source: "continuation", label: "続き" };
    expect(buildUserPrompt(input)).not.toContain(instruction);
  });

  it("相談のその後を、相談した住人の視点で指示する", () => {
    const input = createInput();
    expect(buildUserPrompt(input)).not.toContain("【相談のその後】");

    input.consultEcho = {
      consultId: "c", residentId: B_ID, content: "失敗が怖い。", advice: "小さなことから", reply: "やってみます。",
    };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("Bは最近、住まいの管理人にこう相談した: 失敗が怖い。");
    expect(prompt).toContain("管理人の答え: 小さなことから");
    expect(prompt).toContain("Aは相談のことを知らない");
    expect(prompt).toContain("悩みがA本人や、Aとの関係のことだと読めるときは");
  });

  it("願い事が起きた場面を伝え、住人が知らないことも伝える", () => {
    const input = createInput();
    expect(buildUserPrompt(input)).not.toContain("【この場面】");
    input.wish = { text: "並んで夜空を見てほしい", firstMeeting: false };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("次の場面を描く: 「並んで夜空を見てほしい」");
    expect(prompt).toContain("頼まれたことも知らない");
    expect(prompt).not.toContain("初対面");
    input.wish.firstMeeting = true;
    expect(buildUserPrompt(input)).toContain("関係性: 初対面");
    expect(buildUserPrompt(input)).toContain("2人は今日が初対面");
  });

  it("話し方の説明を渡し、語尾は参考として扱う", () => {
    const input = createInput();
    input.characters[0].speechProfile = {
      label: "子供っぽい", description: "無邪気で幼い印象の話し方", endings: ["〜もん", "〜じゃん"],
      frequentPhrases: [], avoidedPhrases: [], examples: ["わくわくしてきた"],
    };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("話し方: 子供っぽい（無邪気で幼い印象の話し方）");
    expect(prompt).toContain("ときどき出る語尾: 〜もん / 〜じゃん");
    expect(prompt).not.toContain("毎ターン反映");
  });

  it("この2人にしかない会話にするよう、名前を挙げて求める", () => {
    const input = createInput();
    const [a, b] = input.characters;
    expect(buildUserPrompt(input)).toContain(`${a.name}と${b.name}のセリフを入れ替えたら成り立たないようにする`);
  });

  it("初対面では、名乗る前に名前で呼ばせない", () => {
    const input = createInput();
    input.wish = { text: "空を見てほしい", firstMeeting: true };
    expect(buildUserPrompt(input)).toContain("相手が名乗るまでは名前で呼ばない");
  });

  it("行動は必須にせず、セリフから分かるように書かせる", () => {
    const prompt = buildUserPrompt(createInput());
    expect(prompt).toContain("合わなければ入れない");
    expect(prompt).toContain("行動は、セリフを読めば分かるように書く");
  });
});
