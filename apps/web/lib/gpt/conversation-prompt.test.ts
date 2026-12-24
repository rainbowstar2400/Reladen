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
    expect(systemPromptConversation).toContain("各発話は40文字を超えない。長さは話の中身で決め、そろえない");
  });

  it("ここにいない人の話し方は、材料に名前が出てくる人の分だけ渡す", () => {
    const input = createInput();
    input.absentSpeakers = [
      { name: "ハル", firstPerson: "僕", speech: "やわらかい", sample: "今日、いい感じだね" },
      { name: "ナツ", firstPerson: "俺", speech: "荒い" },
    ];
    expect(buildUserPrompt(input)).not.toContain("ここにいない人");

    input.topic = { source: "third_party", label: "ハルの近況" };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("- ハル: 一人称「僕」 / やわらかい / 「今日はいい感じ」を、この人が言うと「今日、いい感じだね」");
    expect(prompt).toContain("話している人の口調に変えず");
    expect(prompt).not.toContain("ナツ");
  });

  it("相づちや短い返事を、回数のノルマにしない", () => {
    expect(systemPromptConversation).toContain("相づちや聞き返し、言いよどみは、程よく入れる");
    const prompt = buildUserPrompt(createInput());
    expect(prompt).not.toMatch(/\d回(以上|まで)|少なくとも\d/);
  });

  it("user prompt に会話のつながりの指示とシチュエーション設定を含む", () => {
    const prompt = buildUserPrompt(createInput());

    expect(prompt).toContain("話の流れが自然につながることを、いちばん優先する");
    expect(prompt).toContain("話題が一段落したら自然に終える");
    expect(prompt).toContain("シチュエーション: 昼休みの廊下で同時に足を止め、目が合った");
  });

  it("職業と興味を登場人物の情報に含める", () => {
    const input = createInput();
    input.characters[0].occupation = "パン職人";
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("職業: パン職人");
    expect(prompt).toContain("話に出てきそうなもの: 料理");
    expect(prompt).toContain("話に出てきそうなもの: 映画");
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

  it("口調の例文を、使ってよいセリフとして渡さない", () => {
    const input = createInput();
    input.characters[0].speechProfile = {
      label: "気の強い", description: "語気の強い話し方", endings: ["〜だろ"],
      frequentPhrases: ["今日はいい感じだな", "ったく"], avoidedPhrases: [],
      examples: ["今日はいい感じだな。", "見せろ。"], sampleAnswer: "今日はいい感じだな。",
    };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("よく使う表現: ったく\n");
    expect(prompt).toContain("「今日はいい感じ」を、この人が言うと: 「今日はいい感じだな。」");
    expect(prompt).toContain("ほかの言い方の見本（この文は使わない）: 「見せろ。」\n");
  });

  it("この2人にしかない会話にするよう、名前を挙げて求める", () => {
    const input = createInput();
    const [a, b] = input.characters;
    expect(buildUserPrompt(input)).toContain(`${a.name}と${b.name}のセリフを入れ替えたら成り立たないようにする`);
  });

  it("長さは2人合わせた発話の数で伝え、前置きを短くさせる", () => {
    const prompt = buildUserPrompt(createInput());
    expect(prompt).toContain("発話は2人合わせて12〜16個");
    expect(prompt).not.toContain("16ターン");
    expect(prompt).toContain("前置きは短くする");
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

  it("作者が書いた補足を、数字や単語の代わりではなく、添える形で伝える", () => {
    const input = createInput();
    const [a, b] = input.characters;
    a.traits = { expressiveness: 1 };
    a.interests = ["イヤホン", "旅"];
    a.notes = {
      about: "平気なふりをする",
      traits: { expressiveness: "感情は強いのに言葉が足りず、荒っぽく出る" },
      topics: { イヤホン: "周りの音を消すため" },
      people: [{ id: b.id, note: "ほっとけない親友" }],
    };
    input.relation.about = "2人だけの記念日がある";
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("表現力: 感情は強いのに言葉が足りず、荒っぽく出る");
    expect(prompt).not.toContain("淡々と事実を述べる");
    expect(prompt).toContain("話に出てきそうなもの: イヤホン（周りの音を消すため）、旅");
    expect(prompt).toContain("この人について: 平気なふりをする");
    expect(prompt).toContain(`${a.name}から見た${b.name}: ほっとけない親友`);
    expect(prompt).toContain("この2人について: 2人だけの記念日がある");
    expect(prompt).toContain("説明するようにセリフへ書かず");
  });

  it("この子のセリフを、口調より優先する見本として、場面と一緒に渡す", () => {
    const input = createInput();
    expect(buildUserPrompt(input)).not.toContain("この人が実際に言うセリフ");
    input.characters[0].notes = { lines: { silly: "全く、なにしてんの？笑", disagree: "" } };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("- 友達が変なことをしていたら: 「全く、なにしてんの？笑」");
    expect(prompt).toContain("口調の説明と食い違うときは、こちらに合わせる");
    expect(prompt).not.toContain("賛成できないとき");
  });

  it("「今日はいい感じ」は、その子の答えがあれば口調の例文の代わりに使う", () => {
    const input = createInput();
    input.characters[0].speechProfile = {
      label: "タメ口", description: "砕けた口調", endings: ["〜だよ"], frequentPhrases: [], avoidedPhrases: [],
      examples: [], sampleAnswer: "今日いい感じじゃん。",
    };
    expect(buildUserPrompt(input)).toContain("今日いい感じじゃん。");
    input.characters[0].notes = { lines: { usual: "今日、いい感じ。" } };
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("- 「今日はいい感じ」と言うなら: 「今日、いい感じ。」");
    expect(prompt).not.toContain("今日いい感じじゃん。");
  });
});
