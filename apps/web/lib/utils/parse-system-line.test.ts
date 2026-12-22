import { describe, expect, it } from 'vitest';
import { parseSystemLine } from '@/lib/utils/parse-system-line';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const names = { [A]: 'ミオ', [B]: 'ソウタ' };

describe('parseSystemLine', () => {
  it('変化がなければ何も表示しない', () => {
    expect(parseSystemLine('', names)).toEqual([]);
  });

  it('印象は変化前ではなく変化後を表示する', () => {
    expect(parseSystemLine(`SYSTEM: ${A}→${B} 好感度: ↑ / ${A}→${B} 印象: none→curious`, names)).toEqual([
      'ミオ から ソウタ への好感度が上昇しました。',
      'ミオ から ソウタ への印象が「気になる」に変化しました。',
    ]);
  });
});
