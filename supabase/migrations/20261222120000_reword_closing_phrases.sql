-- 預設台詞不再用「手機」當主詞。
-- 只改文字還是預設值的台詞，管理員在後台改過的不動。

update public.closing_phrases p
set text = v.new_text
from (values
  ('end', 'passed', '手機先幫大家講了', '收一收，回家'),
  ('end', 'failed', '手機說先不急', '再聊一下'),
  ('after', 'passed', '手機幫大家決定了', '走，下一攤'),
  ('after', 'failed', '手機說這攤先不續', '下次再約'),
  (null, 'passed', '手機算好了：成立', '就這麼決定'),
  (null, 'failed', '手機算好了：不成立', '這次先不要')
) as v (key, outcome, old_text, new_text)
left join public.question_templates t on t.key = v.key
where p.template_id is not distinct from t.id
  and p.outcome = v.outcome
  and p.text = v.old_text;
