import { describe, expect, it } from 'vitest';
import { getJstParts } from '@repo/shared/logic/jst';
import { buildWeatherCommentPrompt } from '@repo/shared/gpt/prompts/weather-comment';

describe('日本時間での判定（サーバーは UTC で動く）', () => {
  it('UTC 0時台は日本の朝9時台として扱う', () => {
    const { user } = buildWeatherCommentPrompt({
      resident: { name: 'ソウタ' } as never,
      weatherKind: 'rain',
      now: new Date('2026-12-22T00:55:08.872Z'),
    });
    expect(user).toContain('現在の時間帯: 朝（9時台）');
  });

  it('年をまたぐ日付も日本時間で返す', () => {
    expect(getJstParts(new Date('2026-12-31T15:30:00Z'))).toEqual({ year: 2027, month: 1, day: 1, hour: 0 });
  });
});
