-- 住人によみがなを追加する
-- 列の追加だけで、既存のデータと動作には影響しない
ALTER TABLE public.residents ADD COLUMN IF NOT EXISTS yomigana text;
