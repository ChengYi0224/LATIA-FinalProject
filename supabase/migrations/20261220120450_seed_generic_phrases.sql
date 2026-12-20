-- 通用台詞：自訂題目、或題目專屬台詞都被停用時使用。
-- 文字是暫定，後台可以改。

insert into public.closing_phrases (template_id, outcome, text) values
  (null, 'passed', '手機算好了：成立'),
  (null, 'failed', '手機算好了：不成立');
