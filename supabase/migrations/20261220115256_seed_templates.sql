-- 預設題目與台詞。管理員可以在後台改。
-- 「該散了嗎」的台詞是使用者定的。「要續攤嗎」的台詞是暫定。

insert into public.question_templates (key, text, default_threshold_pct, sort_order) values
  ('end', '該散了嗎', 50, 1),
  ('after', '要續攤嗎', 50, 2);

insert into public.closing_phrases (template_id, outcome, text)
select t.id, v.outcome, v.text
from public.question_templates t
join (values
  ('end', 'passed', '可以散了'),
  ('end', 'passed', '手機先幫大家講了'),
  ('end', 'failed', '再坐一下'),
  ('end', 'failed', '手機說先不急'),
  ('after', 'passed', '那就續攤吧'),
  ('after', 'passed', '手機幫大家決定了'),
  ('after', 'failed', '今天先到這'),
  ('after', 'failed', '手機說這攤先不續')
) as v (key, outcome, text) on v.key = t.key;
