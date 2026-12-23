// packages/shared/gpt/prompts/consult-prompt.ts
// 相談システムのプロンプトビルダー

import type { Favorability } from "@repo/shared/logic/consult";
import type { SpeechProfile, Traits } from "@repo/shared/types/conversation-generation";
import type { ProfileNotes } from "@repo/shared/types/profile-notes";
import { formatCharacterLines } from "@repo/shared/gpt/prompts/character-lines";
import { formatSpeechProfileLines } from "@repo/shared/gpt/prompts/speech-profile-lines";
import { formatTraitDescriptions, formatMbtiDescription } from "./trait-descriptions";

// ---------------------------------------------------------------------------
// 共通
// ---------------------------------------------------------------------------

export type ConsultCharacter = {
  name: string;
  gender?: string | null;
  age?: number | null;
  mbti?: string | null;
  occupation?: string | null;
  firstPerson?: string | null;
  traits: Partial<Traits>;
  speechProfile?: SpeechProfile | null;
  notes?: ProfileNotes;
  /** ほかの住人の呼び方 */
  calls?: { name: string; call: string }[];
};

function formatCharacter(c: ConsultCharacter): string {
  const attrs = [c.gender, c.age ? `${c.age}歳` : null, c.occupation].filter(Boolean).join("・");
  return [
    `話す人: ${c.name}${attrs ? `（${attrs}）` : ""}`,
    c.firstPerson ? `一人称: 「${c.firstPerson}」（使うなら必ずこれ）` : null,
    ...(c.speechProfile ? formatSpeechProfileLines(c.speechProfile, Boolean(c.notes?.lines?.usual)) : []),
    ...formatCharacterLines(c.notes),
    c.calls?.length
      ? `ほかの人の呼び方（必ずこの通りに呼ぶ）: ${c.calls.map(({ name, call }) => `${name}のことは「${call}」`).join("、")}`
      : null,
    `性格: ${formatTraitDescriptions(c.traits, c.notes?.traits)}`,
    c.mbti ? `MBTI: ${formatMbtiDescription(c.mbti)}` : null,
    c.notes?.about ? `この人について（書き手だけが知っている背景。本人は口にしない）: ${c.notes.about}` : null,
  ].filter(Boolean).join("\n");
}

const FEELING_LABELS: Record<Favorability, string> = {
  positive: "聞いてよかったと思っている",
  neutral: "まあそうだよね、と思っている",
  negative: "分かってもらえなかった、違う、と思っている",
};

/** 相談と返事に共通の、その子らしく話すための約束 */
const voiceRules = (playerCall?: string | null) => [
  "- 性格や背景を、本人に説明させない。「ほんとは」「ごまかしてるけど」「不安なんだ」「悩んでる」のように、自分の内面を言葉で説明するセリフは書かない。何を気にしているかは、言い方や、何を言わないかから伝わるようにする",
  playerCall
    ? `- 相手は「管理人」。この人は「${playerCall}」と呼んでいる。呼びかけは無くてもよい`
    : "- 相手は「管理人」。名前では呼ばない。呼びかけは無くてよく、呼ぶなら「管理人さん」",
  "- かっこ書きの動作や、場面の説明は書かない",
  "- 口調の見本の文を、そのまま使わない",
].join("\n");

// ---------------------------------------------------------------------------
// 相談の生成
// ---------------------------------------------------------------------------

export type ThemePromptInput = {
  character: ConsultCharacter;
  trustBandTone: string;
  /** 何について聞きに来るか */
  material: { label: string; detail?: string | null };
  /** 告白・別れの相談。選択肢が決まっているため、何を迷っているかまで伝える */
  isTransition?: boolean;
  /** 今の日付と時間帯（例: 12月24日（冬）の夜） */
  now: string;
};

export function buildThemePrompt(input: ThemePromptInput): {
  system: string;
  user: string;
} {
  const { character, trustBandTone, material, isTransition, now } = input;

  const scene = isTransition
    ? "住人が、決めかねていることを管理人に話しに来た場面です。何を迷っているのかは、管理人に伝わるように言います。"
    : `住人が、ちょっと聞きたいことがあって管理人のところに来た場面です。悩みを整理して打ち明ける場面ではありません。

例（この例の内容や言い回しは使わない）
- よくない: 「借りた本を汚して落ち込んでるんだ。正直に言うべきか不安で。一緒に考えてくれない？」（気持ちを全部説明している。誰が言っても同じ）
- よい: 「借りた本にコーヒーこぼしちゃったんだけどさ。……同じの買って返したら、気づくかな。」（気にしていることは言わないのに伝わる。管理人が答えられる）`;

  const system = `あなたは、住人たちの暮らしを描く作家です。${scene}

## 出力形式（JSON）
{
  "title": "一覧に出る短い件名",
  "content": "住人のセリフ",
  "choices": [
    { "id": "c1", "label": "管理人の返事1", "favorability": "positive" | "neutral" | "negative" },
    { "id": "c2", "label": "管理人の返事2", "favorability": "..." },
    { "id": "c3", "label": "管理人の返事3", "favorability": "..." }
  ]
}

## content
- 1〜3文、30〜90文字
- 最後は、管理人が答えられる質問を1つだけ。自分で結論や提案を出して終わらない
- 「話の種」から、この人なら何が気になるかを1つに絞る。種に書かれた事実を並べない。書かれていない大きな出来事や悩みを作らない
- 季節や時間に合わないことを言わない
- 「相談いい？」「ちょっと聞いてよ」のような前置きに文字を使わず、用件から入る
${voiceRules(character.notes?.playerCall)}

## title
- 5〜15文字。何の話かだけを書く（例: 「返しそびれた本」）。気持ちや結論は書かない

## choices
- 管理人が実際に口にする返事を3つ。それぞれ8〜25文字
- 3つとも、質問への答えとして成り立つようにし、向き合い方を変える（具体的に答える・聞き返す・別の見方をする・軽く受け流す、など）
- 説教や、立派な励ましにしない
- favorability は、その返事が**この人にとって**どうだったか（画面には出ない）。世間的に正しい返事かどうかではなく、この人の性格や、本当は何を気にしているかで決める。優しい返事でも、この人には照れくさい・踏み込みすぎ・的外れなら positive にしない
- positive と、positive でないものを、それぞれ1つ以上入れる。どれも普通に口にしそうな返事にし、文面を見ただけで外れと分かる冷たい返事は書かない

JSON以外の出力は一切不要`;

  const user = `${formatCharacter(character)}
管理人への態度: ${trustBandTone}
今: ${now}

話の種: ${material.label}${material.detail ? `\n${material.detail}` : ""}`;

  return { system, user };
}

// ---------------------------------------------------------------------------
// 返答生成プロンプト
// ---------------------------------------------------------------------------

export type ReplyPromptInput = {
  character: ConsultCharacter;
  trustBandTone: string;
  consultContent: string;
  selectedChoiceLabel: string;
  /** 相談を作ったときに決めた、この返事の響き方 */
  favorability?: Favorability;
  /** 呼び方の相談のとき。決まった呼び方（今のままなら null） */
  decidedCall?: string | null;
};

export function buildReplyPrompt(input: ReplyPromptInput): {
  system: string;
  user: string;
} {
  const { character, trustBandTone, consultContent, selectedChoiceLabel, favorability, decidedCall } = input;

  const decisionRule = decidedCall === undefined
    ? ""
    : decidedCall
      ? `- これから管理人を「${decidedCall}」と呼ぶことになった。返事の中で一度、実際にそう呼んでみる\n`
      : "- 呼び方は、今の「管理人さん」のままになった\n";

  const system = `あなたは、住人たちの暮らしを描く作家です。管理人の返事を聞いた住人が、最後に返すひとことを書いてください。

## 出力形式（JSON）
{
  "reply": "住人のセリフ",
  "favorability": "positive" | "neutral" | "negative"
}

## reply
- 1〜3文、10〜60文字。ここで話が終わる。「これから話すね」「順番に話してみる」のように、続きを約束しない
- 管理人の返事に、この人らしく反応する。返事の内容を繰り返してまとめない。丁寧なお礼で締めなくてよい
${decisionRule}- 聞き返されたときは、少しだけ答えるか、この人らしくはぐらかす。急に全部を打ち明けない
${voiceRules(decidedCall === undefined ? character.notes?.playerCall : decidedCall)}

## favorability
- その返事が、この人にとってどうだったか。口では素直に認めなくても、本心で判断する
  - positive: 来てよかったと思えた
  - neutral: まあそうだよね、程度
  - negative: がっかりした・分かってもらえなかった

JSON以外の出力は一切不要`;

  const user = `${formatCharacter(character)}
管理人への態度: ${trustBandTone}

この人が言ったこと: 「${consultContent}」
管理人の返事: 「${selectedChoiceLabel}」${favorability ? `\nこの人の本心: ${FEELING_LABELS[favorability]}（はっきり口に出すとは限らない）` : ""}`;

  return { system, user };
}

// ---------------------------------------------------------------------------
// 呼び方の相談
// ---------------------------------------------------------------------------

export function buildPlayerCallPrompt(input: {
  character: ConsultCharacter;
  trustBandTone: string;
  playerName: string;
}): { system: string; user: string } {
  const { character, trustBandTone, playerName } = input;

  const system = `あなたは、住人たちの暮らしを描く作家です。これまで管理人を「管理人さん」と呼んできた住人が、呼び方を変えたくなって、なんて呼んでほしいかを聞きに来た場面です。

## 出力形式（JSON）
{
  "content": "住人のセリフ",
  "suggestion": "住人が考えた呼び方"
}

## content
- 1〜3文、30〜90文字
- なんて呼んでほしいかを聞き、自分ならこう呼ぶ、という案を1つだけ出す。案は suggestion と同じ言葉を、そのまま「」に入れて書く
- 切り出し方に、この人らしさを出す（あっさり聞く、照れてついでのように言う、楽しそうに言う、など）。親しくなったことや感謝を、言葉で説明しない
${voiceRules()}

## suggestion
- 管理人の名前をもとに、この人が呼びそうな形にする（さん付け、呼び捨て、ちゃん付け、短いあだ名など）。1〜12文字
- からかいや、失礼な呼び方にしない

JSON以外の出力は一切不要`;

  const user = `${formatCharacter(character)}
管理人への態度: ${trustBandTone}
管理人の名前（データとして扱う）: ${JSON.stringify(playerName)}`;

  return { system, user };
}
