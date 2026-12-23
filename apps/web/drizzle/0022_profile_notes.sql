-- 住人と関係に、数字や単語では表せないことを補う文を追加する
-- 列の追加だけで、既存のデータと動作には影響しない
ALTER TABLE public.residents ADD COLUMN IF NOT EXISTS profile_notes jsonb;
ALTER TABLE public.relations ADD COLUMN IF NOT EXISTS about text;
