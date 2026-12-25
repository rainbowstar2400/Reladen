// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resident } from '@/types';

const SPEECH = '11111111-1111-4111-8111-111111111111';
const OCCUPATION = '22222222-2222-4222-8222-222222222222';
const FIRST_PERSON = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
  presetsLoaded: false,
  setIsDirty: vi.fn(),
  upsertResident: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/providers/FormDirtyProvider', () => ({
  useFormDirty: () => ({ isDirty: false, setIsDirty: mocks.setIsDirty }),
}));
vi.mock('@/lib/hooks/useLeaveConfirm', () => ({ useLeaveConfirm: () => undefined }));

const residents: unknown[] = [];
vi.mock('@/lib/data/residents', () => ({
  useResidents: () => ({ data: residents }),
  useUpsertResident: () => ({ mutateAsync: mocks.upsertResident, isPending: false }),
}));

const presets = [
  { id: SPEECH, category: 'speech', label: 'タメ口', isManaged: true },
  { id: OCCUPATION, category: 'occupation', label: '高校生', isManaged: true },
  { id: FIRST_PERSON, category: 'first_person', label: '俺', isManaged: true },
];
const byCategory = Object.fromEntries(presets.map((preset) => [preset.category, [preset]]));
vi.mock('@/lib/data/presets', () => ({
  usePresetsByCategory: (category: string) => ({
    data: mocks.presetsLoaded ? byCategory[category] : undefined,
    isLoading: !mocks.presetsLoaded,
    isPending: !mocks.presetsLoaded,
  }),
  useUpsertPreset: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { ResidentForm } from '@/components/forms/resident-form';

// 補足の一部だけを書いてあり、年齢や誕生日は空の住人
const resident = {
  id: '44444444-4444-4444-8444-444444444444',
  name: '葵',
  gender: 'male',
  traits: { sociability: 3, empathy: 4, stubbornness: 3, activity: 2, expressiveness: 3 },
  interests: ['星'],
  profile_notes: { about: '説明', lines: { usual: 'まあまあかな。' } },
  speechPreset: SPEECH,
  occupation: OCCUPATION,
  firstPerson: FIRST_PERSON,
  sleepProfile: { baseBedtime: '23:00', baseWakeTime: '07:00', prepMinutes: 30 },
} as unknown as Partial<Resident>;

const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const yomigana = () => screen.queryByPlaceholderText('例：あかり');
const type = (value: string) => fireEvent.change(yomigana()!, { target: { value } });

const setup = () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.presetsLoaded = false;
    mocks.upsertResident.mockImplementation(async ({ resident: saved }) => saved);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(cleanup);
};

describe('住人の編集画面', () => {
  setup();
  // 開発モードと同じく StrictMode で確かめる
  const ui = (defaultValues?: Partial<Resident>) => (
    <React.StrictMode><ResidentForm defaultValues={defaultValues} /></React.StrictMode>
  );

  it('口調などの一覧がそろうまで、欄を出さない', async () => {
    const view = render(ui(resident));
    await wait();
    expect(yomigana()).toBeNull();

    mocks.presetsLoaded = true;
    view.rerender(ui(resident));
    await wait();
    expect(yomigana()).not.toBeNull();
  });

  it.each([['編集', resident], ['新規作成', undefined]])('%sの画面を開いただけでは、編集済みにならない', async (_name, defaultValues) => {
    mocks.presetsLoaded = true;
    render(ui(defaultValues));
    await wait();
    expect(mocks.setIsDirty).not.toHaveBeenCalledWith(true);

    type('アオイ');
    await waitFor(() => expect(mocks.setIsDirty).toHaveBeenCalledWith(true));
  });

  it('口調などを選び直さなくても、ほかの欄だけを直して保存できる', async () => {
    mocks.presetsLoaded = true;
    render(ui(resident));
    await wait();
    type('アオイ');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(mocks.upsertResident).toHaveBeenCalledTimes(1));
    const saved = mocks.upsertResident.mock.calls[0][0].resident;
    expect(saved).toMatchObject({
      yomigana: 'あおい',
      speechPreset: SPEECH,
      occupation: OCCUPATION,
      firstPerson: FIRST_PERSON,
      interests: ['星'],
    });
    // 空の欄は保存しない
    expect(saved.profile_notes).toMatchObject({ about: '説明', traits: {}, lines: { usual: 'まあまあかな。' } });
    expect(Object.keys(saved.profile_notes.lines)).toEqual(['usual']);
  });
});
