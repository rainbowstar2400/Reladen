'use client';

import React from 'react';

import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Resident, Preset } from '@/types';
import type {
  ResidentWithRelations,
  TempRelationData,
  RelationType,
  PresetCategory,
} from '@/types';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { useUpsertResident, useResidents } from '@/lib/data/residents';
import { useMemo, useState, useEffect } from 'react';
import { QUESTIONS, calculateMbti, type Answer } from '@/lib/mbti';
import { useRouter } from 'next/navigation';
import { SleepProfile } from '../../../../packages/shared/logic/schedule';
import { ClickableRatingBox } from '@/components/ui/clickable-rating-box';
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { NumberStepper } from '@/components/ui/number-stepper';
import { relationTypeEnum } from '@/lib/drizzle/schema';
import { useFormDirty } from '@/components/providers/FormDirtyProvider';
import { useLeaveConfirm } from '@/lib/hooks/useLeaveConfirm';
import { usePresetsByCategory, useUpsertPreset } from '@/lib/data/presets';
import { toHiragana } from '@repo/shared/logic/resident-name';
import { Loader2 } from 'lucide-react';
import { TRAIT_BEHAVIOR_MAP, traitTier } from '@repo/shared/gpt/prompts/trait-descriptions';
import { ABOUT_MAX_LENGTH, LINE_SITUATIONS, MAX_PEOPLE, NOTE_MAX_LENGTH, PLAYER_CALL_MAX_LENGTH, parseProfileNotes, type ProfileNotes } from '@repo/shared/types/profile-notes';
import { DEFAULT_TRAITS, FEELING_LABELS, RELATION_LABELS, TRAIT_LABELS } from '@/lib/constants/labels';

// === フォーム内で使う選択肢（まずは固定配列で運用） ===
const MBTI_TYPES = [
  'INTJ', 'INTP', 'ENTJ', 'ENTP',
  'INFJ', 'INFP', 'ENFJ', 'ENFP',
  'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ',
  'ISTP', 'ISFP', 'ESTP', 'ESFP',
] as const;

// 職業・一人称の <Select> で使う「手動入力」用の特別な値
const MANUAL_INPUT_KEY = '--manual--';

// フォームのZodスキーマ
// ここでは「ラベル」（文字列）と「管理フラグ」を保持する。
const residentFormSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1, '名前は必須です'),
  // 検索と名前順の並び替えに使う
  yomigana: z.string(),
  mbti: z.string().optional().nullable(),
  traits: z.object({
    sociability: z.number().int().min(1).max(5),
    empathy: z.number().int().min(1).max(5),
    stubbornness: z.number().int().min(1).max(5),
    activity: z.number().int().min(1).max(5),
    expressiveness: z.number().int().min(1).max(5),
  }),

  // --- プリセット項目 (ラベル) ---
  speechPreset: z.string({ required_error: '口調を選択してください' }).min(1, '口調を選択してください'),
  occupation: z.string().optional().nullable(),
  firstPerson: z.string({ required_error: '一人称を選択してください' }).min(1, '一人称を選択してください'),
  speechPresetDescription: z.string().optional().nullable(),
  speechPresetExample: z.string().optional().nullable(),

  // --- プリセット管理フラグ ---
  isSpeechPresetManaged: z.boolean().default(false),
  isOccupationManaged: z.boolean().default(false),
  isFirstPersonManaged: z.boolean().default(false),

  gender: z.preprocess(
    v => (v === '' || v == null ? undefined : v),
    z.enum(['male', 'female', 'nonbinary', 'other'], {
      required_error: '性別を選択してください'
    })
  ),
  age: z.preprocess(
    v => (v === '' || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(120).optional()
  ),

  // 誕生日 (月)
  birthMonth: z.preprocess(
    v => (v === '' || v == null ? undefined : Number(v)),
    z.number().int().min(1).max(12).optional()
  ),
  // 誕生日 (日)
  birthDay: z.preprocess(
    v => (v === '' || v == null ? undefined : Number(v)),
    z.number().int().min(1).max(31).optional()
  ),

  // 話に出てきそうなもの（単語）と、そのひとこと
  interests: z.array(z.object({ value: z.string(), note: z.string().max(NOTE_MAX_LENGTH) })).optional(),
  // 性格の数字が、この子の場合どう表に出るか
  traitNotes: z.record(z.string(), z.string().max(NOTE_MAX_LENGTH)),
  // 話によく出てきそうな人
  people: z.array(z.object({ id: z.string(), note: z.string().max(NOTE_MAX_LENGTH) })).max(MAX_PEOPLE),
  // この子について
  about: z.string().max(ABOUT_MAX_LENGTH),
  // 管理人の呼び方（本人が聞きに来て決まる）
  playerCall: z.string().max(PLAYER_CALL_MAX_LENGTH),
  // この子なら、なんて言う？
  lines: z.record(z.string(), z.string().max(NOTE_MAX_LENGTH)),

  // 必須項目にするため .number({ required_error: ... }) を使用
  sleepBedtime: z.preprocess(
    v => (v === '' || v == null ? undefined : Number(v)),
    z.number({ required_error: '時刻を選択してください' }).int().min(0).max(23)
  ),
  sleepWakeTime: z.preprocess(
    v => (v === '' || v == null ? undefined : Number(v)),
    z.number({ required_error: '時刻を選択してください' }).int().min(0).max(23)
  ),
});

type ResidentFormValues = z.infer<typeof residentFormSchema>;

/** 同じ名前のプリセットが複数あるとき、選択肢には1つだけ出す（選択肢は名前で区別するため） */
function isFirstOfLabel(preset: Preset, index: number, presets: Preset[]): boolean {
  return presets.findIndex((other) => other.label === preset.label) === index;
}

/** 数字だけのときの、会話での出方の説明 */
function describeTrait(key: keyof typeof TRAIT_LABELS, value: number): string {
  const tier = traitTier(value);
  return tier === 'neutral' ? '（ふつう）' : TRAIT_BEHAVIOR_MAP[key][tier];
}

/** 保存された値から、補足の欄の初期値を作る */
function toNoteFields(resident: Partial<Resident> | undefined) {
  const notes = parseProfileNotes(resident?.profile_notes);
  // 書かれていない欄も空文字で入れる。欄が抜けていると、触っていなくても編集済みと判定される
  const withBlanks = (labels: object, saved: Partial<Record<string, string>> | undefined): Record<string, string> =>
    Object.fromEntries(Object.keys(labels).map((key) => [key, saved?.[key] ?? '']));
  return {
    interests: resident?.interests?.map((value) => ({ value, note: notes.topics?.[value] ?? '' })) ?? [],
    traitNotes: withBlanks(TRAIT_LABELS, notes.traits),
    people: notes.people ?? [],
    about: notes.about ?? '',
    playerCall: notes.playerCall ?? '',
    lines: withBlanks(LINE_SITUATIONS, notes.lines),
  };
}

/** 空の欄を除いて、保存する形にする */
function toProfileNotes(values: ResidentFormValues, residentIds: Set<string>): ProfileNotes {
  const filled = (entries: [string, string][]) =>
    Object.fromEntries(entries.map(([key, note]) => [key, note.trim()]).filter(([, note]) => note));
  return parseProfileNotes({
    about: values.about,
    playerCall: values.playerCall.trim() || undefined,
    traits: filled(Object.entries(values.traitNotes)),
    lines: filled(Object.entries(values.lines)),
    topics: filled((values.interests ?? []).map((item) => [item.value, item.note])),
    // 削除された住人は残さない
    people: values.people.filter((person) => residentIds.has(person.id)),
  });
}

// Relation_Sim の defaultAffections に相当
const defaultScores: Record<RelationType, number> = {
  none: 30,
  acquaintance: 35,
  friend: 45,
  best_friend: 65,
  lover: 65,
  family: 55,
};

const DEFAULT_TEMP_RELATION: TempRelationData = {
  relationType: 'none',
  feelingLabelTo: 'none',
  feelingScoreTo: 30,
  feelingLabelFrom: 'none',
  feelingScoreFrom: 30,
  nicknameTo: '',
  nicknameFrom: '',
  about: '',
};

// tempRelations
const hasRelationChanges = (relation?: TempRelationData) => {
  if (!relation) return false;

  return (
    relation.relationType !== DEFAULT_TEMP_RELATION.relationType ||
    relation.feelingLabelTo !== DEFAULT_TEMP_RELATION.feelingLabelTo ||
    relation.feelingLabelFrom !== DEFAULT_TEMP_RELATION.feelingLabelFrom ||
    relation.feelingScoreTo !== DEFAULT_TEMP_RELATION.feelingScoreTo ||
    relation.feelingScoreFrom !== DEFAULT_TEMP_RELATION.feelingScoreFrom ||
    relation.nicknameTo.trim().length > 0 ||
    relation.nicknameFrom.trim().length > 0 ||
    Boolean(relation.about?.trim())
  );
};

type ResidentFormProps = {
  // 編集時は Relation データも受け取る
  defaultValues?: Partial<Resident>;
  onSubmitted?: () => void;
};

/**
 * 口調・一人称・職業は、プリセットを読み込むまで名前が分からない。
 * 読み込む前に編集を始めると未選択のまま残るため、そろってからフォームを出す。
 */
export function ResidentForm(props: ResidentFormProps) {
  const speech = usePresetsByCategory('speech');
  const occupation = usePresetsByCategory('occupation');
  const firstPerson = usePresetsByCategory('first_person');

  if (speech.isPending || occupation.isPending || firstPerson.isPending) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        読み込み中…
      </div>
    );
  }
  return <ResidentFormFields {...props} />;
}

function ResidentFormFields({ defaultValues, onSubmitted }: ResidentFormProps) {
  const router = useRouter();

  const formDefaultValues = defaultValues as Partial<ResidentWithRelations>;

  const { data: speechPresets = [] } = usePresetsByCategory('speech');
  const { data: occPresets = [] } = usePresetsByCategory('occupation');
  const { data: fpPresets = [] } = usePresetsByCategory('first_person');

  // すべてのプリセットをマージ (デフォルトプリセット含む)
  const allPresets = useMemo(() => {
    return [...speechPresets, ...occPresets, ...fpPresets];
  }, [speechPresets, occPresets, fpPresets]);

  const upsertPreset = useUpsertPreset();

  const findOrCreatePreset = async (
    label: string | undefined | null,
    category: PresetCategory,
    isManaged: boolean,
    extras?: { description?: string | null; example?: string | null }
  ): Promise<string | undefined> => {
    if (!label || label.trim().length === 0) {
      return undefined;
    }
    const trimmedLabel = label.trim();
    const speechDescription = extras?.description ?? null;
    const speechExample = extras?.example ?? null;

    const allCategoryPresets = allPresets.filter((p: Preset) => p.category === category);
    // 同じ名前が複数あるときは、この住人が今使っているものを優先し、別のものへ付け替えない
    const currentIds = [formDefaultValues?.speechPreset, formDefaultValues?.occupation, formDefaultValues?.firstPerson];
    const sameLabel = allCategoryPresets.filter((p: Preset) => p.label === trimmedLabel);
    const existing = sameLabel.find((p: Preset) => currentIds.includes(p.id)) ?? sameLabel[0];

    if (existing) {
      let needsUpdate = false;
      const updatePayload: Partial<Preset> = { id: existing.id };
      // 一覧にある口調はほかの住人と共有なので、住人の画面からは説明や例文を書き換えない
      const canEditText = category === 'speech' && !existing.isManaged;

      if (isManaged && !existing.isManaged) {
        updatePayload.isManaged = true;
        needsUpdate = true;
      }
      if (canEditText && speechDescription !== existing.description) {
        updatePayload.description = speechDescription;
        needsUpdate = true;
      }
      if (canEditText && speechExample !== existing.example) {
        updatePayload.example = speechExample;
        needsUpdate = true;
      }

      if (needsUpdate) {
        console.log(`Preset ${trimmedLabel} (${existing.id}) を更新します`, updatePayload);
        // (フックから取得した upsertPreset を参照)
        await upsertPreset.mutateAsync(updatePayload);
      }
      return existing.id;
    }

    const newPreset: Partial<Preset> = {
      label: trimmedLabel,
      category,
      isManaged,
      description: category === 'speech' ? speechDescription : undefined,
      example: category === 'speech' ? speechExample : undefined,
    };
    console.log(`Preset ${trimmedLabel} を新規作成 (isManaged: ${isManaged})`, newPreset);
    // (フックから取得した upsertPreset を参照)
    const savedPreset = await upsertPreset.mutateAsync(newPreset);
    return savedPreset.id;
  };

  const findPresetById = (id: string | undefined): Preset | undefined => {
    if (!id) return undefined;
    return allPresets.find((p: Preset) => p.id === id);
  };


  // フォームで使う「管理プリセット」
  const managedPresets = useMemo(() => {
    const speech = allPresets
      .filter((p: Preset) => p.category === 'speech' && p.isManaged)
      .filter(isFirstOfLabel)
      .sort((a: Preset, b: Preset) => a.label.localeCompare(b.label));
    const occupation = allPresets
      .filter((p: Preset) => p.category === 'occupation' && p.isManaged)
      .filter(isFirstOfLabel)
      .sort((a: Preset, b: Preset) => a.label.localeCompare(b.label));
    const first_person = allPresets
      .filter((p: Preset) => p.category === 'first_person' && p.isManaged)
      .filter(isFirstOfLabel)
      .sort((a: Preset, b: Preset) => a.label.localeCompare(b.label));
    return { speech, occupation, first_person };
  }, [allPresets]);

  const defaultSpeechPreset = findPresetById(formDefaultValues?.speechPreset);
  const defaultOccPreset = findPresetById(formDefaultValues?.occupation);
  const defaultFpPreset = findPresetById(formDefaultValues?.firstPerson);

  const initialValues = useMemo(() => {
      const traitsObj = { ...DEFAULT_TRAITS, ...formDefaultValues?.traits };
      const timeToHour = (time: string | undefined): number | undefined => {
        if (typeof time === 'string' && time.includes(':')) {
          const hour = parseInt(time.split(':')[0], 10);
          return isNaN(hour) ? undefined : hour;
        }
        return undefined;
      };
      const currentSleepProfile = (formDefaultValues?.sleepProfile ?? {}) as Partial<SleepProfile>;
      const [defaultMonth, defaultDay] = (formDefaultValues?.birthday ?? '/').split('/');
      const birthMonthNum = defaultMonth ? parseInt(defaultMonth, 10) : undefined;
      const birthDayNum = defaultDay ? parseInt(defaultDay, 10) : undefined;

      return {
        ...formDefaultValues,
        name: formDefaultValues?.name ?? '',
        yomigana: formDefaultValues?.yomigana ?? '',
        // 空の項目も、toNoteFields と同じ理由で欄ごと入れておく
        gender: formDefaultValues?.gender ?? undefined,
        age: formDefaultValues?.age ?? undefined,
        mbti: formDefaultValues?.mbti ?? undefined,
        traits: traitsObj,

        speechPreset: defaultSpeechPreset?.label ?? undefined,
        speechPresetDescription: defaultSpeechPreset?.description ?? null,
        speechPresetExample: defaultSpeechPreset?.example ?? null,
        occupation: defaultOccPreset?.label ?? null,
        firstPerson: defaultFpPreset?.label ?? undefined,

        isSpeechPresetManaged: false,
        isOccupationManaged: false,
        isFirstPersonManaged: false,
        ...toNoteFields(formDefaultValues),

        birthMonth: isNaN(birthMonthNum as number) ? undefined : birthMonthNum,
        birthDay: isNaN(birthDayNum as number) ? undefined : birthDayNum,

        sleepBedtime: timeToHour(currentSleepProfile.baseBedtime),
        sleepWakeTime: timeToHour(currentSleepProfile.baseWakeTime),
      };
      // 依存配列にプリセットのロード状態を追加
    }, [formDefaultValues, defaultSpeechPreset, defaultOccPreset, defaultFpPreset]);

  const form = useForm<ResidentFormValues>({
    resolver: zodResolver(residentFormSchema),
    defaultValues: initialValues,
  });

  // ローカルの isDirty 状態を取得
  const { isDirty: isFormDirty } = form.formState;

  // グローバル状態のセッターを取得
  const { setIsDirty: setGlobalDirty } = useFormDirty();

  // ローカルの isDirty をグローバル状態に同期
  useEffect(() => {
    setGlobalDirty(isFormDirty);

  }, [isFormDirty, setGlobalDirty]);

  // ブラウザ操作 (リロード/戻る) の監視フックを呼び出す
  useLeaveConfirm();

  // 他の住人リストを取得 (自分を除く)
  const { data: allResidents } = useResidents();
  const otherResidents = useMemo(() => {
    if (!allResidents) return [];
    const currentId = formDefaultValues?.id;
    if (currentId) {
      // 編集モード：自分を除外
      return allResidents.filter(r => r.id !== currentId);
    }
    // 新規作成モード：既存の住人をすべて返す
    return allResidents;
  }, [allResidents, formDefaultValues?.id]);

  // フォーム内の関係設定を管理する State
  const [tempRelations, setTempRelations] = useState<Record<string, TempRelationData>>(() => {
    // defaultValues.initialRelations (加工済み) ではなく、
    // defaultValues (DBからの生データ) と otherResidents から
    // フォーム用の tempRelations を「生成」する
    return initializeTempRelations(formDefaultValues, otherResidents);
  });
  const [savingRelations, setSavingRelations] = useState(false);

  // (追加) defaultValues や otherResidents が非同期でロードされたら State を再同期
  // (useState の遅延初期化は一度しか実行されないため、
  //  DBデータ (formDefaultValues) や住人リスト (otherResidents) が
  //  後からロードされた場合に備えて Effect で再設定する)
  useEffect(() => {
    // 既存の tempRelations (ユーザーが編集中の可能性) とマージする
    const newRelations = initializeTempRelations(formDefaultValues, otherResidents);

    // 既存の値を尊重しつつ、新しい初期値をマージする
    setTempRelations(prev => {
      const merged = { ...newRelations };
      // ユーザーが既に編集した値 (prev) があれば、そちらを優先する
      // (ただし、この例では簡潔さのため newRelations で上書き)
      // ※より厳密には new と prev の deep merge が必要だが、
      // フォームロード時の一回限りの初期化と割り切る
      return newRelations;
    });

  }, [formDefaultValues, otherResidents]); // 依存配列に

  // 関係設定の State を更新するヘルパー
  const handleRelationChange = (
    targetId: string,
    field: keyof TempRelationData,
    value: string | number | RelationType
  ) => {
    setTempRelations(prev => {
      // ターゲットIDの現在の設定 (なければデフォルト)
      const currentRelation = prev[targetId] ?? { ...DEFAULT_TEMP_RELATION };
      const updatedRelation = { ...currentRelation, [field]: value };

      // 関係タイプ変更時: 手動編集されていない好感度を推奨値に自動セット
      if (field === 'relationType') {
        const newType = value as RelationType;
        const recommended = defaultScores[newType];
        if (!currentRelation.scoreManuallyEditedTo) {
          updatedRelation.feelingScoreTo = recommended;
        }
        if (!currentRelation.scoreManuallyEditedFrom) {
          updatedRelation.feelingScoreFrom = recommended;
        }
      }

      // 好感度を直接編集したら手動編集フラグを立てる
      if (field === 'feelingScoreTo') {
        updatedRelation.scoreManuallyEditedTo = true;
      }
      if (field === 'feelingScoreFrom') {
        updatedRelation.scoreManuallyEditedFrom = true;
      }

      return {
        ...prev,
        [targetId]: updatedRelation,
      };
    });
  };

  //  初期化ロジック (コンポーネント内ヘルパー)
  const handleSaveRelationsOnly = async () => {
    const currentId = form.getValues('id');
    if (!currentId) {
      window.alert('先に住人を保存してください。');
      return;
    }
    setSavingRelations(true);
    try {
      await upsert.mutateAsync({
        resident: { id: currentId },
        relations: tempRelations,
      });
    } finally {
      setSavingRelations(false);
    }
  };

  function initializeTempRelations(
    defaults: Partial<ResidentWithRelations> | undefined,
    others: Resident[]
  ): Record<string, TempRelationData> {
    const currentId = defaults?.id;

    // Skip when there are no other residents to relate to
    if (!others || others.length === 0) {
      return {};
    }

    const initial: Record<string, TempRelationData> = {};

    // Existing records for relations/feelings/nicknames (empty arrays when creating new)
    const relationsArr = defaults?.relations ?? [];
    const feelingsFromArr = defaults?.feelingsFrom ?? []; // 自分 -> 相手
    const feelingsToArr = defaults?.feelingsTo ?? [];     // 相手 -> 自分
    const nicknamesToArr = defaults?.nicknamesTo ?? [];   // 自分が相手を呼ぶ
    const nicknamesFromArr = defaults?.nicknamesFrom ?? []; // 相手が自分を呼ぶ

    for (const target of others) {
      const targetId = target.id;

      // 該当するデータを探す
      const relation =
        relationsArr.find(r => r.b_id === targetId) ||
        (currentId ? relationsArr.find(r => r.a_id === targetId && r.b_id === currentId) : undefined);
      const feelingTo = feelingsFromArr.find(f => f.to_id === targetId);
      const feelingFrom = feelingsToArr.find(f => f.from_id === targetId);
      const nicknameTo = nicknamesToArr.find(n => n.to_id === targetId);
      const nicknameFrom = nicknamesFromArr.find(n => n.from_id === targetId);

      // フォーム用の TempRelationData を構築
      initial[targetId] = {
        relationType: relation?.type ?? 'none',
        familySubType: (relation as any)?.family_sub_type ?? null,
        about: relation?.about ?? '',

        feelingLabelTo: feelingTo?.label ?? DEFAULT_TEMP_RELATION.feelingLabelTo,
        feelingScoreTo: feelingTo?.score ?? DEFAULT_TEMP_RELATION.feelingScoreTo,

        feelingLabelFrom: feelingFrom?.label ?? DEFAULT_TEMP_RELATION.feelingLabelFrom,
        feelingScoreFrom: feelingFrom?.score ?? DEFAULT_TEMP_RELATION.feelingScoreFrom,

        // 既存データがある場合はスコアが手動設定済みとみなす
        scoreManuallyEditedTo: Boolean(feelingTo),
        scoreManuallyEditedFrom: Boolean(feelingFrom),

        nicknameTo: nicknameTo?.nickname ?? '',
        nicknameFrom: nicknameFrom?.nickname ?? '',
      };
    }
    return initial;
  };

  // 選択中の住人ID
  const [editingRelationTargetId, setEditingRelationTargetId] = useState<string | null>(null);

  // 選択中の住人オブジェクトを取得するヘルパー
  const selectedRelationTarget = useMemo(() => {
    if (!editingRelationTargetId) return null;
    return otherResidents.find(r => r.id === editingRelationTargetId);
  }, [editingRelationTargetId, otherResidents]);

  const configuredRelations = useMemo(() => {
    return otherResidents.reduce((acc, resident) => {
      const relation = tempRelations[resident.id];
      if (hasRelationChanges(relation)) {
        acc.push({ resident, relation: relation ?? DEFAULT_TEMP_RELATION });
      }
      return acc;
    }, [] as { resident: Resident; relation: TempRelationData }[]);
  }, [otherResidents, tempRelations]);

  // 診断パネルの開閉と、各設問のスコア（1〜5、初期値は中立3）
  const [showDiagnosis, setShowDiagnosis] = useState(false);
  const [diagScores, setDiagScores] = useState<Record<string, number>>(
    () => Object.fromEntries(QUESTIONS.map(q => [q.id, 3]))
  );
  useEffect(() => {
    if (!showDiagnosis) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowDiagnosis(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showDiagnosis]);


  const answers: Answer[] = useMemo(
    () => Object.entries(diagScores).map(([id, score]) => ({ id, score })),
    [diagScores]
  );
  const onDiagScoreChange = (id: string, score: number) =>
    setDiagScores(prev => ({ ...prev, [id]: score }));

  const upsert = useUpsertResident();

  async function handleSubmit(values: ResidentFormValues) {
    // findOrCreatePreset が DBフック (allPresets) を参照するため、
    // ここで allPresets を参照できるようにする

    // フォームの「ラベル」から UUID を非同期で取得/作成
    const [speechPresetId, occupationId, firstPersonId] = await Promise.all([
      findOrCreatePreset(
        values.speechPreset,
        'speech',
        values.isSpeechPresetManaged,
        {
          description: values.speechPresetDescription,
          example: values.speechPresetExample,
        }
      ),
      findOrCreatePreset(values.occupation, 'occupation', values.isOccupationManaged),
      findOrCreatePreset(values.firstPerson, 'first_person', values.isFirstPersonManaged),
    ]);

    // ... (normalizedMbti, gender, interests, hourToTime, sleepProfile, birthday のロジックは変更なし) ...
    const normalizedMbti: (typeof MBTI_TYPES)[number] | undefined =
      values.mbti && values.mbti.trim().length > 0
        ? (values.mbti as (typeof MBTI_TYPES)[number])
        : undefined;
    const gender = values.gender as ('male' | 'female' | 'nonbinary' | 'other') | undefined;
    const interests = values.interests?.map(item => item.value).filter(Boolean) ?? [];
    const hourToTime = (hour: number | undefined): string | undefined => {
      if (hour == null) return undefined;
      return String(hour).padStart(2, '0') + ':00';
    };
    const currentSleepProfile = (formDefaultValues?.sleepProfile ?? {}) as Partial<SleepProfile>;
    const sleepProfile =
      (values.sleepBedtime != null && values.sleepWakeTime != null)
        ? {
          ...currentSleepProfile,
          baseBedtime: hourToTime(values.sleepBedtime)!,
          baseWakeTime: hourToTime(values.sleepWakeTime)!,
          prepMinutes: 30,
        }
        : undefined;
    const birthday =
      values.birthMonth != null && values.birthDay != null
        ? `${String(values.birthMonth).padStart(2, '0')}/${String(values.birthDay).padStart(2, '0')}`
        : undefined;

    // 最終的なペイロード (DBの型) を作成
    const payload: Partial<Resident> = {
      id: values.id,
      name: values.name,
      // ひらがなに揃えて保存する。消したことも保存するため、空なら null を送る
      yomigana: toHiragana(values.yomigana).trim() || null,
      mbti: normalizedMbti,
      traits: values.traits,

      // ここに変換後の UUID をセット
      speechPreset: speechPresetId,
      occupation: occupationId,
      firstPerson: firstPersonId,

      gender,
      age: typeof values.age === 'number' ? values.age : undefined,
      // 全部消したことも保存するため、空でも送る
      interests,
      profile_notes: toProfileNotes(values, new Set(otherResidents.map((other) => other.id))),
      birthday: birthday,
      ...(sleepProfile ? { sleepProfile } : {}),
    };

    // 住民データ (payload) と関係データ (tempRelations) を渡す
    const saved = await upsert.mutateAsync({
      resident: payload,
      relations: tempRelations,
    });

    // フォームのリセット (saved は DB の型 = UUID持ち)
    // (findPresetById を使う)
    const savedSpeechPreset = findPresetById(saved.speechPreset);
    const savedOccPreset = findPresetById(saved.occupation);
    const savedFpPreset = findPresetById(saved.firstPerson);

    // 変換ヘルパー (formDefaultValues と同じ)
    const timeToHour = (time: string | undefined): number | undefined => {
      // time が文字列であり、かつ ':' を含む場合のみ処理を続行
      if (typeof time === 'string' && time.includes(':')) {
        const hour = parseInt(time.split(':')[0], 10);
        return isNaN(hour) ? undefined : hour;
      }
      // それ以外 (undefined, null, 空文字, ':' がない文字列) は undefined を返す
      return undefined;
    };

    const [savedMonth, savedDay] = (saved.birthday ?? '/').split('/');
    const resetBirthMonth = savedMonth ? parseInt(savedMonth, 10) : undefined;
    const resetBirthDay = savedDay ? parseInt(savedDay, 10) : undefined;

    // form.reset (変更なし)
    form.reset({
      ...values,
      id: saved.id,
      name: saved.name,
      yomigana: saved.yomigana ?? '',
      mbti: saved.mbti ?? '',
      traits: saved.traits ?? { ...DEFAULT_TRAITS },

      // DBデータ(savedPreset)からラベルをセット
      speechPreset: savedSpeechPreset?.label ?? (values.speechPreset ?? null),
      speechPresetDescription: savedSpeechPreset?.description ?? (values.speechPresetDescription ?? null),
      speechPresetExample: savedSpeechPreset?.example ?? (values.speechPresetExample ?? null),
      occupation: savedOccPreset?.label ?? (values.occupation ?? null),
      firstPerson: savedFpPreset?.label ?? (values.firstPerson ?? null),

      // 管理フラグはリセット
      isSpeechPresetManaged: false,
      isOccupationManaged: false,
      isFirstPersonManaged: false,

      // DB の型からフォームの型へ
      ...toNoteFields(saved),

      birthMonth: isNaN(resetBirthMonth as number) ? undefined : resetBirthMonth,
      birthDay: isNaN(resetBirthDay as number) ? undefined : resetBirthDay,

      // 変更: 変換関数を使う
      sleepBedtime: timeToHour(saved.sleepProfile?.baseBedtime),
      sleepWakeTime: timeToHour(saved.sleepProfile?.baseWakeTime),
    });

    // onSubmitted の前にグローバル Dirty を手動で解除
    // handleSubmit が成功したら、遷移アラートは不要
    setGlobalDirty(false);
    onSubmitted?.();
  }

  // 興味・関心 (useFieldArray)
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "interests",
  });
  const people = useFieldArray({ control: form.control, name: 'people', keyName: 'key' });
  const watchTraits = form.watch('traits');
  const watchPeople = form.watch('people');

  // 新しく追加する興味・関心の入力値を管理
  const [newInterest, setNewInterest] = useState('');
  const addInterest = () => {
    const value = newInterest.trim();
    if (!value) return;
    // 同じ単語が2つあると、ひとことがどちらのものか分からなくなる
    if (!form.getValues('interests')?.some((item) => item.value === value)) append({ value, note: '' });
    setNewInterest('');
  };

  // 3つのプリセットすべての状態を監視
  const watchSpeechPreset = form.watch('speechPreset');
  const watchOccupation = form.watch('occupation');
  const watchFirstPerson = form.watch('firstPerson');
  const watchName = form.watch('name');
  const watchResidentId = form.watch('id');
  const speechExamplePlaceholder = useMemo(() => {
    return `例: 　今日はいい感じだね。　のように書いてください`;
  }, [watchFirstPerson]);

  // マネージドプリセットのリストを MOCK -> DBフック (managedPresets) に変更
  const speechPresetLabels = useMemo(() => managedPresets.speech.map(p => p.label), [managedPresets.speech]);
  const occupationPresetLabels = useMemo(() => managedPresets.occupation.map(p => p.label), [managedPresets.occupation]);
  const firstPersonPresetLabels = useMemo(() => managedPresets.first_person.map(p => p.label), [managedPresets.first_person]);

  // 「手動入力」モードかどうかを判定
  // (値が空文字'' = 手動入力が選択された直後 OR 値が存在し、かつプリセットリストに無い = 手動入力中/非管理データ)
  const isSpeechManual = (watchSpeechPreset === '') || (watchSpeechPreset != null && !speechPresetLabels.includes(watchSpeechPreset));
  // 新しい口調を作っているあいだは、同じ質問がそちらの例文欄にあるので、重ねて尋ねない
  const lineSituations = Object.entries(LINE_SITUATIONS).filter(
    ([key]) => key !== 'usual' || !isSpeechManual || form.getValues('lines.usual'),
  );
  const isOccupationManual = (watchOccupation === '') || (watchOccupation != null && !occupationPresetLabels.includes(watchOccupation));
  const isFirstPersonManual = (watchFirstPerson === '') || (watchFirstPerson != null && !firstPersonPresetLabels.includes(watchFirstPerson));

  return (
    <Form {...form}>

      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">

        {/* 基本情報 */}
        <div className="space-y-4 pt-2 border-t">
          <h2 className="text-sm font-semibold">基本情報</h2>

          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem className="space-y-2">
                <FormLabel>名前 <span className="text-red-500">*</span></FormLabel>
                <FormControl>
                  <Input placeholder="例：アカリ" {...field} />
                </FormControl>
                <FormMessage>{form.formState.errors.name?.message as string}</FormMessage>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="yomigana"
            render={({ field }) => (
              <FormItem className="space-y-2">
                <FormLabel>よみがな</FormLabel>
                <FormControl>
                  <Input placeholder="例：あかり" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* 年齢/誕生日、性別/職業 */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-x-6 gap-y-4 md:items-start">

            {/* 年齢 (md: 4カラム) */}
            <div className="md:col-span-4 min-w-0">
              <FormField
                control={form.control}
                name="age"
                render={({ field }) => (
                  <FormItem className="space-y-2">
                    <FormLabel className="block">年齢</FormLabel>
                    <FormControl>
                      <NumberStepper
                        value={field.value != null ? Number(field.value) : undefined}
                        onChange={(v) => field.onChange(v)}
                        min={1}
                        max={120}
                        suffix="歳"
                        placeholder="20"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* 誕生日 (md: 8カラム) */}
            <div className="md:col-span-8 min-w-0">
              <FormItem className="space-y-2">
                <FormLabel className="block">誕生日</FormLabel>
                <div className="flex items-center gap-2">
                  {/* MM (月) */}
                  <FormField
                    control={form.control}
                    name="birthMonth"
                    render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <Input
                            placeholder="MM"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(e.target.value === '' ? '' : Number(e.target.value))
                            }
                            onBlur={field.onBlur}
                            inputMode="numeric"
                            type="text"
                            pattern="^\d{1,2}$"
                            className="w-[80px]"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  {/* / テキスト */}
                  <span className="text-lg text-muted-foreground">/</span>
                  {/* DD (日) */}
                  <FormField
                    control={form.control}
                    name="birthDay"
                    render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <Input
                            placeholder="DD"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(e.target.value === '' ? '' : Number(e.target.value))
                            }
                            onBlur={field.onBlur}
                            inputMode="numeric"
                            type="text"
                            pattern="^\d{1,2}$"
                            className="w-[80px]"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>
                {/* エラーメッセージ (月・日どちらでも表示) */}
                <FormMessage>{form.formState.errors.birthMonth?.message as string}</FormMessage>
                <FormMessage>{form.formState.errors.birthDay?.message as string}</FormMessage>
              </FormItem>
            </div>

            {/* 性別（md: 4カラム） */}
            <div className="md:col-span-4 min-w-0">
              <FormField
                control={form.control}
                name="gender"
                render={({ field }) => {
                  const v = field.value ?? '';
                  return (
                    <FormItem className="space-y-2">
                      {/* ラベルは常に上段に出す */}
                      <FormLabel className="block">性別 <span className="text-red-500">*</span></FormLabel>
                      <FormControl>
                        <Select
                          value={v}
                          onValueChange={(value) => field.onChange(value)}
                        >
                          <SelectTrigger className="w-[150px]">
                            <SelectValue placeholder="（未設定）" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="male">男性</SelectItem>
                            <SelectItem value="female">女性</SelectItem>
                            <SelectItem value="nonbinary">なし</SelectItem>
                            <SelectItem value="other">その他</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            </div>

            {/* 職業 (Select + Manual UI) (md: 8カラム) */}
            <div className="md:col-span-8 min-w-0 space-y-3">
              <FormField
                control={form.control}
                name="occupation"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="block">職業</FormLabel>
                    {/* プリセットロード中は Select を無効化 */}
                    <Select
                      onValueChange={(value) => {
                        if (value === MANUAL_INPUT_KEY) {
                          field.onChange('');
                        } else {
                          field.onChange(value);
                        }
                      }}
                      value={isOccupationManual ? MANUAL_INPUT_KEY : field.value ?? ''}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="（未選択）" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {managedPresets.occupation.map((preset) => (
                          <SelectItem key={preset.id} value={preset.label}>
                            {preset.label}
                          </SelectItem>
                        ))}
                        <SelectItem value={MANUAL_INPUT_KEY} className="text-blue-600">
                          （手動で入力）
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />

              {isOccupationManual && (
                <div className="space-y-3 pl-2 border-l-2 border-dashed">
                  <FormField
                    control={form.control}
                    name="occupation"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-sm text-muted-foreground">手動入力</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="例：サラリーマン"
                            {...field}
                            value={field.value ?? ''}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="isOccupationManaged"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center justify-end space-x-2 pt-1">
                        <FormLabel className="text-sm text-muted-foreground">
                          プリセットに追加
                        </FormLabel>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 会話 */}
        <div className="space-y-4 pt-2 border-t">
          <h2 className="text-sm font-semibold">会話</h2>

          {/* 一人称 (Select + Manual UI) */}
          <div className="md:col-span-5 min-w-0 space-y-3">
            <FormField
              control={form.control}
              name="firstPerson"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>一人称 <span className="text-red-500">*</span></FormLabel>
                  {/* プリセットロード中は Select を無効化 */}
                  <Select
                    onValueChange={(value) => {
                      if (value === MANUAL_INPUT_KEY) {
                        field.onChange('');
                      } else {
                        field.onChange(value);
                      }
                    }}
                    value={isFirstPersonManual ? MANUAL_INPUT_KEY : field.value ?? ''}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="（未選択）" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {/* managedPresets.first_person を使用 */}
                      {managedPresets.first_person.map((preset) => (
                        <SelectItem key={preset.id} value={preset.label}>
                          {preset.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={MANUAL_INPUT_KEY} className="text-blue-600">
                        （手動で入力）
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />

            {isFirstPersonManual && (
              <div className="space-y-3 pl-2 border-l-2 border-dashed">
                <FormField
                  control={form.control}
                  name="firstPerson"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm text-muted-foreground">手動入力</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="例：ウチ"
                          {...field}
                          value={field.value ?? ''}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="isFirstPersonManaged"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center justify-end space-x-2">
                      <FormLabel className="text-sm text-muted-foreground">
                        プリセットに追加
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
            )}
          </div>

          {/* 話し方プリセット (Select + Manual UI) */}
          <div className="md:col-sppan-5 min-w-0 space-y-3">
            <FormField
              control={form.control}
              name="speechPreset"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>口調 <span className="text-red-500">*</span></FormLabel>
                  {/* プリセットロード中は Select を無効化 */}
                  <Select
                    onValueChange={(value) => {
                      if (value === MANUAL_INPUT_KEY) {
                        field.onChange('');
                        form.setValue('speechPresetDescription', '');
                        form.setValue('speechPresetExample', '');
                      } else {
                        field.onChange(value);
                        // managedPresets.speech を使用
                        const preset = managedPresets.speech.find(p => p.label === value);
                        form.setValue('speechPresetDescription', preset?.description ?? '');
                        form.setValue('speechPresetExample', preset?.example ?? '');
                      }
                    }}
                    value={isSpeechManual ? MANUAL_INPUT_KEY : field.value ?? ''}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="（未選択）" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {/* managedPresets.speech を使用 */}
                      {managedPresets.speech.map((preset) => (
                        <SelectItem key={preset.id} value={preset.label}>
                          {preset.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={MANUAL_INPUT_KEY} className="text-blue-600">
                        （手動で入力）
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />

            {/* 手動入力が選択された時だけ「入力欄」を表示 */}
            {isSpeechManual && (
              <div className="space-y-3 pl-2 border-l-2 border-dashed">
                <FormField
                  control={form.control}
                  name="speechPreset"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Input
                          placeholder="例：子供っぽい"
                          {...field}
                          value={field.value ?? ''}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="speechPresetDescription"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm text-muted-foreground">説明</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder="例：幼い印象の話し方：「〜だね！」「やったぁ」など"
                          {...field}
                          value={field.value ?? ''}
                          rows={2}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="speechPresetExample"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm text-muted-foreground">例文：「今日はいい感じ」ということを、どのように言いますか？」</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={speechExamplePlaceholder}
                          {...field}
                          value={field.value ?? ''}
                          rows={2}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="isSpeechPresetManaged"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center justify-end space-x-2">
                      <FormLabel className="text-sm text-muted-foreground">
                        プリセットに追加
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
            )}

            {/* プリセット選択中（かつ手動ではない）場合、「特徴の表示」を表示 */}
            {!isSpeechManual && (
              <FormItem>
                <FormLabel className="text-sm text-muted-foreground">説明</FormLabel>
                <FormControl>
                  <div className="space-y-2">
                    <p className="min-h-[60px] w-full rounded-md border border-white/45 bg-white/10 px-3 py-2 text-sm text-white/70">
                      {form.watch('speechPresetDescription') || '（プリセットを選択すると説明が表示されます）'}
                    </p>
                  </div>
                </FormControl>
              </FormItem>
            )}
          </div>

          {/* この子なら、なんて言う？ */}
          <div className="space-y-2">
            <Label>この子なら、なんて言う？（任意）</Label>
            <div className="space-y-3">
              {lineSituations.map(([key, situation]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`line-${key}`} className="text-sm font-normal text-muted-foreground">
                    {situation}
                  </Label>
                  <Input
                    id={`line-${key}`}
                    maxLength={NOTE_MAX_LENGTH}
                    placeholder={key === 'usual' ? form.watch('speechPresetExample') ?? '' : undefined}
                    {...form.register(`lines.${key}`)}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* 管理人の呼び方。本人が聞きに来て決まったあとだけ、直せるように出す */}
          {parseProfileNotes(formDefaultValues?.profile_notes).playerCall && (
            <div className="space-y-2">
              <Label htmlFor="player-call">あなたの呼び方</Label>
              <Input id="player-call" maxLength={PLAYER_CALL_MAX_LENGTH} {...form.register('playerCall')} />
            </div>
          )}

          {/* 話に出てきそうなもの */}
          <div className="space-y-2">
            <Label htmlFor="new-interest">話に出てきそうなもの</Label>
            <p className="text-xs text-muted-foreground">
              好きなものでなくても構いません。無理に埋めず、この子の話に出てきそうなものだけを。ひとことは空でも大丈夫です。
            </p>
            <div className="flex gap-2">
              <Input
                id="new-interest"
                placeholder="例：イヤホン"
                value={newInterest}
                onChange={(e) => setNewInterest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  addInterest();
                }}
              />
              <Button type="button" variant="secondary" disabled={!newInterest.trim()} onClick={addInterest}>
                追加
              </Button>
            </div>
            <div className="space-y-2 pt-1">
              {fields.map((field, index) => (
                <div key={field.id} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate rounded-full border border-white/25 bg-white/15 px-3 py-1 text-center text-sm">
                    {field.value}
                  </span>
                  <Input
                    aria-label={`${field.value}のひとこと`}
                    placeholder="例：音楽のためではなく、周りの音を消すため"
                    maxLength={NOTE_MAX_LENGTH}
                    {...form.register(`interests.${index}.note`)}
                  />
                  <button
                    type="button"
                    aria-label={`${field.value}を外す`}
                    onClick={() => remove(index)}
                    className="px-1 font-bold text-white/50 hover:text-red-400"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <FormMessage />
          </div>

          {/* 話によく出てきそうな人 */}
          {otherResidents.length > 0 && (
            <div className="space-y-2">
              <Label>話によく出てきそうな人</Label>
              <p className="text-xs text-muted-foreground">
                この子から見て、どんな相手かを書けます。
              </p>
              <Select
                value=""
                onValueChange={(id) => people.append({ id, note: '' })}
                disabled={watchPeople.length >= MAX_PEOPLE}
              >
                <SelectTrigger className="w-[300px]" aria-label="話によく出てきそうな人を追加">
                  <SelectValue placeholder="（住人を選んで追加）" />
                </SelectTrigger>
                <SelectContent>
                  {otherResidents
                    .filter((other) => !watchPeople.some((person) => person.id === other.id))
                    .map((other) => (
                      <SelectItem key={other.id} value={other.id}>{other.name}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <div className="space-y-2 pt-1">
                {people.fields.map((person, index) => {
                  const name = otherResidents.find((other) => other.id === person.id)?.name;
                  if (!name) return null;
                  return (
                    <div key={person.key} className="flex items-center gap-2">
                      <span className="w-28 shrink-0 truncate rounded-full border border-white/25 bg-white/15 px-3 py-1 text-center text-sm">
                        {name}
                      </span>
                      <Input
                        aria-label={`${name}へのひとこと`}
                        placeholder="例：ほっとけない親友"
                        maxLength={NOTE_MAX_LENGTH}
                        {...form.register(`people.${index}.note`)}
                      />
                      <button
                        type="button"
                        aria-label={`${name}を外す`}
                        onClick={() => people.remove(index)}
                        className="px-1 font-bold text-white/50 hover:text-red-400"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 活動傾向 */}
        <div className="space-y-4 pt-2 border-t">
          <h2 className="text-sm font-semibold">睡眠</h2>

          {/* 睡眠スケジュール (Datalist + Suffix に変更) */}
          <div className="grid grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="sleepBedtime"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>就寝 <span className="text-red-500">*</span></FormLabel>
                  <FormControl>
                    <NumberStepper
                      value={field.value != null ? Number(field.value) : undefined}
                      onChange={(v) => field.onChange(v)}
                      min={0}
                      max={23}
                      loop
                      suffix="時"
                      placeholder="23"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="sleepWakeTime"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>起床 <span className="text-red-500">*</span></FormLabel>
                  <FormControl>
                    <NumberStepper
                      value={field.value != null ? Number(field.value) : undefined}
                      onChange={(v) => field.onChange(v)}
                      min={0}
                      max={23}
                      loop
                      suffix="時"
                      placeholder="7"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </div>

        {/* パーソナリティ */}
        <div className="space-y-2 pt-2 border-t">
          <h2 className="text-sm font-semibold">パーソナリティ</h2>

          {/* 性格 traits */}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">性格パラメータ（1〜5で選択）</h3>
            <p id="age-help" className="text-xs text-muted-foreground mt-1">
              数値が高いほどその性格が強い（よく表れる）ことを示します。
            </p>
            {(
              Object.entries(TRAIT_LABELS) as [keyof typeof TRAIT_LABELS, string][]
            ).map(([key, label]) => (
              <FormField
                key={key}
                control={form.control}
                name={`traits.${key}` as const}
                render={({ field }) => (
                  <FormItem>
                    {/* グリッドの分割を 2 (ラベル) : 3 (ボックス) に変更 */}
                    <div className="grid grid-cols-5 items-center gap-3">
                      <FormLabel className="col-span-2 text-sm">{label}</FormLabel>

                      <div className="col-span-3">
                        <FormControl>
                          <ClickableRatingBox
                            value={field.value ?? DEFAULT_TRAITS[key]}
                            onChange={(newValue) => field.onChange(newValue)}
                          />
                        </FormControl>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`trait-note-${key}`} className="text-xs font-normal text-muted-foreground">
                        会話では、こんなふうに出ます（違えば書き換えられます）
                      </Label>
                      <Input
                        id={`trait-note-${key}`}
                        className="text-sm"
                        maxLength={NOTE_MAX_LENGTH}
                        placeholder={describeTrait(key, watchTraits?.[key] ?? DEFAULT_TRAITS[key])}
                        {...form.register(`traitNotes.${key}`)}
                      />
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
          </div>

          {/* この子について */}
          <FormField
            control={form.control}
            name="about"
            render={({ field }) => (
              <FormItem>
                <Label htmlFor="resident-about">この子について</Label>
                <p className="text-xs text-muted-foreground">
                  上の欄では表せない、でもこれがないとこの子にならないことを。会話での言葉選びや反応に影響します。
                </p>
                <FormControl>
                  <Textarea
                    id="resident-about"
                    rows={3}
                    maxLength={ABOUT_MAX_LENGTH}
                    placeholder="例：平気なふりをするが、親友には見抜かれている"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* --- MBTI（診断 または手動で選択） --- */}
          <FormField
            control={form.control}
            name="mbti"
            render={({ field }) => {
              const v = field.value ?? '';
              return (
                <FormItem className="space-y-2">
                  <FormLabel className="text-base font-semibold">
                    MBTI（診断 または手動で選択）
                  </FormLabel>
                  <FormControl>
                    <div className="relative w-full flex items-center">
                      {/* 左側：診断ボタン */}
                      <div className="absolute left-8">
                        <Button
                          type="button"
                          onClick={() => setShowDiagnosis(true)}
                          className="border border-white/65 bg-white/30 text-white/95 shadow-[0_10px_18px_rgba(6,18,32,0.16)] hover:bg-white/36 px-5 py-2"
                        >
                          診断する
                        </Button>
                      </div>
                      {/* 中央：ラベル＋セレクト */}
                      <div className="mx-auto flex items-center gap-2">
                        <label
                          htmlFor="mbti-select"
                          className="text-sm text-white/70 whitespace-nowrap"
                        >
                          手動で選択：
                        </label>
                        <Select value={v} onValueChange={(value) => field.onChange(value)}>
                          <SelectTrigger className="min-w-[140px]">
                            <SelectValue placeholder="（未設定）" />
                          </SelectTrigger>
                          <SelectContent>
                            {[
                              'INTJ', 'INTP', 'ENTJ', 'ENTP',
                              'INFJ', 'INFP', 'ENFJ', 'ENFP',
                              'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ',
                              'ISTP', 'ISFP', 'ESTP', 'ESFP',
                            ].map((t) => (
                              <SelectItem key={t} value={t}>
                                {t}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              );
            }}
          />
        </div>

        {/* 初期関係設定 */}
        {/* 新規作成時 (IDなし) は表示しない */}
        {otherResidents.length > 0 && (
          <div className="space-y-4 pt-2 border-t">
            <h2 className="text-sm font-semibold">元々の関係の設定</h2>
            <p className="text-xs text-muted-foreground">
              この住人({watchName || '...'})が他の住人と既に持っている関係性を登録します。
            </p>

            {/* 設定済みの関係の表示 */}
            {configuredRelations.length > 0 && (
              <div
                className="space-y-2 rounded-md border bg-white/10 p-3"
                style={{ backgroundColor: 'rgba(255,255,255,0.14)', borderColor: 'rgba(255,255,255,0.4)' }}
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm font-semibold">既に登録済みの関係</p>
                </div>
                <div className="space-y-2">
                  {configuredRelations.map(({ resident, relation }) => {
                    const relationLabel = RELATION_LABELS[relation.relationType] ?? relation.relationType;
                    const impressionToLabel = FEELING_LABELS[relation.feelingLabelTo] ?? relation.feelingLabelTo;
                    const impressionFromLabel = FEELING_LABELS[relation.feelingLabelFrom] ?? relation.feelingLabelFrom;

                    return (
                      <div
                        key={resident.id}
                        className="flex flex-col gap-2 rounded-lg border bg-white/24 px-3 py-2 shadow-sm sm:flex-row sm:items-center sm:justify-between"
                        style={{ backgroundColor: 'rgba(255,255,255,0.34)', borderColor: 'rgba(255,255,255,0.65)' }}
                      >
                        <div className="space-y-1">
                          <p className="text-sm font-semibold">{resident.name}</p>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>関係: <span className="text-foreground">{relationLabel}</span></span>
                            <span>印象: <span className="text-foreground">{impressionToLabel}</span> / <span className="text-foreground">{impressionFromLabel}</span></span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant={editingRelationTargetId === resident.id ? 'default' : 'secondary'}
                            size="sm"
                            onClick={() => setEditingRelationTargetId(resident.id)}
                            className="!border-white/65 !bg-none !bg-white/34 !text-slate-700 !shadow-none hover:!bg-white/38"
                            style={{
                              backgroundImage: 'none',
                              backgroundColor: 'rgba(255,255,255,0.44)',
                              border: '1px solid rgba(255,255,255,0.7)',
                              boxShadow: '0 10px 18px rgba(6,18,32,0.16)',
                              color: 'rgba(90,90,90,0.9)',
                            }}
                          >
                            {editingRelationTargetId === resident.id ? '編集中' : '編集'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 対象の住人を選択するリスト */}
            <div className="space-y-2">
              <Label>相手住人</Label>
              <Select
                value={editingRelationTargetId ?? ''}
                onValueChange={(value) => {
                  setEditingRelationTargetId(value === 'none' ? null : value);
                }}
              >
                <SelectTrigger className="w-[300px]">
                  <SelectValue placeholder="（設定する住人を選択）" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">（選択解除）</SelectItem>
                  {otherResidents.map((target) => (
                    <SelectItem key={target.id} value={target.id}>
                      {target.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 選択された場合にのみ設定カードを表示 */}
            {selectedRelationTarget && (() => {
              const target = selectedRelationTarget;
              const currentRel = tempRelations[target.id] ?? DEFAULT_TEMP_RELATION;
              const thisName = watchName || '住人';
              const targetName = target.name;

              return (
                <Card key={target.id} className="mt-4 border-dashed">
                  <CardHeader>
                    <CardTitle className="text-base">
                      {target.name} との関係
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-6">

                    {/* 関係性 (Select) */}
                    <div className="space-y-2">
                      <Label>関係性</Label>
                      <Select
                        value={currentRel.relationType}
                        onValueChange={(value: RelationType) =>
                          handleRelationChange(target.id, 'relationType', value)
                        }
                      >
                        <SelectTrigger className="w-[200px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {relationTypeEnum.enumValues.map((type) => (
                            <SelectItem key={type} value={type}>
                              {RELATION_LABELS[type] ?? type}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* F-3: 家族種別セレクト（type='family' のときのみ表示） */}
                    {currentRel.relationType === 'family' && (
                      <div className="space-y-2">
                        <Label>家族種別</Label>
                        <Select
                          value={currentRel.familySubType ?? ''}
                          onValueChange={(value: string) =>
                            handleRelationChange(target.id, 'familySubType', value)
                          }
                        >
                          <SelectTrigger className="w-[200px]">
                            <SelectValue placeholder="選択してください" />
                          </SelectTrigger>
                          <SelectContent>
                            {['兄', '姉', '弟', '妹', '父', '母', '祖父', '祖母', 'その他'].map((sub) => (
                              <SelectItem key={sub} value={sub}>
                                {sub}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* この2人について */}
                    <div className="space-y-2">
                      <Label htmlFor={`about-${target.id}`}>この2人について</Label>
                      <Textarea
                        id={`about-${target.id}`}
                        rows={2}
                        maxLength={ABOUT_MAX_LENGTH}
                        placeholder="例：中学からの付き合い。2人だけの記念日がある"
                        value={currentRel.about ?? ''}
                        onChange={(e) => handleRelationChange(target.id, 'about', e.target.value)}
                      />
                    </div>

                    {/*  好感度と呼び方を縦二段組にする Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-8">

                      {/* 左列: 好感度 */}
                      <div className="space-y-6">
                        {/* 自分 -> 相手 */}
                        <div className="space-y-2">
                          <Label htmlFor={`score-to-${target.id}`}>
                            {thisName} → {targetName} の好感度 ({currentRel.feelingScoreTo})
                          </Label>
                          <div className="flex items-center gap-2">
                            <Input
                              id={`score-to-${target.id}`}
                              type="number"
                              min={0} max={100}
                              className="w-16"
                              value={currentRel.feelingScoreTo}
                              onChange={(e) => handleRelationChange(target.id, 'feelingScoreTo', Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                            />
                            <Slider
                              value={[currentRel.feelingScoreTo]}
                              onValueChange={([value]) => handleRelationChange(target.id, 'feelingScoreTo', value)}
                              min={0} max={100} step={1}
                            />
                          </div>
                        </div>

                        {/* 相手 -> 自分 */}
                        <div className="space-y-2">
                          <Label htmlFor={`score-from-${target.id}`}>
                            {targetName} → {thisName} の好感度 ({currentRel.feelingScoreFrom})
                          </Label>
                          <div className="flex items-center gap-2">
                            <Input
                              id={`score-from-${target.id}`}
                              type="number"
                              min={0} max={100}
                              className="w-16"
                              value={currentRel.feelingScoreFrom}
                              onChange={(e) => handleRelationChange(target.id, 'feelingScoreFrom', Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                            />
                            <Slider
                              value={[currentRel.feelingScoreFrom]}
                              onValueChange={([value]) => handleRelationChange(target.id, 'feelingScoreFrom', value)}
                              min={0} max={100} step={1}
                            />
                          </div>
                        </div>
                      </div>

                      {/* 右列: 呼び方 */}
                      <div className="space-y-6">
                        {/* 自分 -> 相手 */}
                        <div className="space-y-2">
                          <Label htmlFor={`nick-to-${target.id}`}>
                            呼び方　{thisName} → {targetName}
                          </Label>
                          <Input
                            id={`nick-to-${target.id}`}
                            placeholder={`例: ${targetName}さん`}
                            value={currentRel.nicknameTo}
                            onChange={(e) =>
                              handleRelationChange(target.id, 'nicknameTo', e.target.value)
                            }
                          />
                        </div>

                        {/* 相手 -> 自分 */}
                        <div className="space-y-2">
                          <Label htmlFor={`nick-from-${target.id}`}>
                            呼び方　{targetName} → {thisName}
                          </Label>
                          <Input
                            id={`nick-from-${target.id}`}
                            placeholder={`例: ${thisName}さん`}
                            value={currentRel.nicknameFrom}
                            onChange={(e) =>
                              handleRelationChange(target.id, 'nicknameFrom', e.target.value)
                            }
                          />
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })()}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={handleSaveRelationsOnly}
            disabled={!watchResidentId || savingRelations || upsert.isPending || upsertPreset.isPending}
          >
            {savingRelations ? '関係を保存中...' : '関係のみ保存'}
          </Button>
        </div>

        <div className="flex justify-end gap-2">
          {/* プリセット保存中もボタンを無効化 */}
          <Button
            type="submit"
            disabled={upsert.isPending || upsertPreset.isPending}
            className="!border-white/55 !bg-none !bg-white/24 !text-white/95 !shadow-none hover:!bg-white/28"
            style={{
              backgroundImage: 'none',
              backgroundColor: 'rgba(255,255,255,0.34)',
              border: '1px solid rgba(255,255,255,0.65)',
              boxShadow: '0 10px 18px rgba(6,18,32,0.16)',
            }}
          >
            {upsert.isPending ? '保存中…' : '保存'}
          </Button>
        </div>

      </form>

      {/* 診断パネル (MBTI診断) */}
      {
        showDiagnosis && (
          <>
            {/* Backdrop（背景クリックで閉じる） */}
            <div
              className="fixed inset-0 z-40 bg-white/10 backdrop-blur-[6px]"
              onClick={() => setShowDiagnosis(false)}
              aria-hidden="true"
            />

            {/* 右側スライドのサイドパネル */}
            <aside
              className="fixed right-[32px] top-[clamp(24px,3vw,56px)] z-50 h-[min(78vh,860px)] w-[360px] max-w-[84vw] rounded-3xl border border-white/70 bg-white/34 text-slate-700 shadow-[0_18px_40px_rgba(6,18,32,0.18)] backdrop-blur-md outline-none animate-in slide-in-from-right duration-200 [&_.text-muted-foreground]:text-slate-500 [&_.text-foreground]:text-slate-700 [&_*]:text-slate-700"
              style={{ backgroundColor: 'rgba(255,255,255,0.44)', borderColor: 'rgba(255,255,255,0.7)' }}
              role="dialog"
              aria-modal="true"
            >
              {/* ... (パネルのヘッダー) ... */}
              <div className="flex items-center justify-between border-b border-white/40 px-4 py-3">
                <h3 className="text-sm font-semibold">MBTI 診断</h3>
                <button
                  type="button"
                  className="text-sm text-slate-600 hover:underline"
                  onClick={() => setShowDiagnosis(false)}
                >
                  閉じる（Esc）
                </button>
              </div>
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
                {/* 質問リスト（スライダー） */}
                {QUESTIONS.map((q) => (
                  <div key={q.id} className="grid grid-cols-5 items-center gap-3">
                    <div className="col-span-3 text-sm">{q.text}</div>
                    <div className="col-span-2">
                      <ClickableRatingBox
                        value={diagScores[q.id]}
                        onChange={(newValue) => onDiagScoreChange(q.id, newValue)}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* フッター操作 */}
              <div className="flex justify-end gap-2 border-t border-white/40 px-4 py-2">
                <Button
                  type="button"
                  onClick={() => {
                    const mbti = calculateMbti(answers);
                    // ← MBTI セレクトにだけ結果を反映（保存は元の「保存」ボタン）
                    form.setValue('mbti', mbti, {
                      shouldDirty: true,
                      shouldTouch: true,
                      shouldValidate: true,
                    });
                    setShowDiagnosis(false);
                  }}
                >
                  診断して反映
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setShowDiagnosis(false)}
                >
                  反映せず閉じる
                </Button>
              </div>
            </aside>
          </>
        )
      }
    </Form >
  );
}
