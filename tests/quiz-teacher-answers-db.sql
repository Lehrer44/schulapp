-- Run after quiz-modes-db.sql and supabase/quiz_teacher_answers.sql (same dedicated EMPTY test database).
\set ON_ERROR_STOP on
-- The teacher receives classic answers as they arrive; buzzer answers stay staged; nobody else gets them.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); j jsonb;
begin
 insert into auth.users values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.quiz_live_create('{"title":"Antworten","rules_version":1,"questions":[{"type":"single","text":"Farbe?","points":2,"playMode":"classic","options":[{"id":"o1","text":"Blau","correct":true},{"id":"o2","text":"Grün","correct":false}]},{"type":"shortanswer","text":"Buzzer","answers":["4"],"points":5,"playMode":"buzzer"}]}');
 assert (j->>'ok')::boolean,j::text;sid:=(j->>'session_id')::uuid;
 insert into public.quiz_live_participants(id,session_id,name) values(a,sid,'A'),(b,sid,'B');
 insert into private.test_tokens values(a,'ta'),(b,'tb');
 assert public.quiz_live_start(sid)->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,a,0,'"o1"','ta')->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,b,0,'"o2"','tb')->>'ok'='true';
 j:=public.quiz_live_teacher_state(sid);
 assert (select array_agg(r->>'answer' order by r->>'answer') from jsonb_array_elements(j->'responses') r)=array['o1','o2'],j::text;
 assert (select bool_and(r->'is_correct'='null'::jsonb) from jsonb_array_elements(j->'responses') r),'no evaluation before the reveal';
 -- A student still sees only the own answer.
 j:=public.quiz_live_student_state_secure(sid,b,'tb');assert j->'own_response'->>'answer'='o2' and not j?'responses',j::text;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.quiz_live_teacher_state(sid)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub',owner_id::text,false);
 -- Buzzer question: answers appear only for entries that were called.
 assert public.quiz_live_reveal_question(sid,0)->>'ok'='true';
 assert public.quiz_live_navigate(sid,1)->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,a,1,'{"buzz":true}','ta')->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,b,1,'{"buzz":true}','tb')->>'ok'='true';
 j:=public.quiz_live_teacher_state(sid);
 assert j->'responses'->0->'answer'='{"buzz":true}'::jsonb and j->'responses'->1->'answer'='null'::jsonb,j::text;
 assert not has_function_privilege('anon','public.quiz_live_teacher_state(uuid)','execute');
end;$$;
select 'PASS: teacher sees classic answers before the reveal; buzzer stays staged; owner only' as result;
