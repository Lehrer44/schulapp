-- Run after quiz-modes-db.sql, player_kick.sql and supabase/quiz_presence.sql (same dedicated EMPTY test database).
\set ON_ERROR_STOP on
-- The player page reports away/back; only the owner sees it in the teacher state.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); j jsonb;
begin
 insert into auth.users values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.quiz_live_create('{"title":"Weg","rules_version":1,"questions":[{"type":"truefalse","text":"Frage","points":1,"correct":true,"playMode":"classic"}]}');sid:=(j->>'session_id')::uuid;
 insert into public.quiz_live_participants(id,session_id,name) values(a,sid,'A'),(b,sid,'B');
 insert into private.test_tokens values(a,'wa'),(b,'wb');
 assert public.quiz_live_presence(sid,a,'wa',true)->>'ok'='true';
 assert public.quiz_live_presence(sid,a,'falsch',true)->>'error'='INVALID_PARTICIPANT_TOKEN';
 assert public.quiz_live_presence(sid,a,'wa',null)->>'error'='INVALID_INPUT';
 j:=public.quiz_live_teacher_state(sid);
 assert (select bool_and((r->>'away')::boolean=(r->'participant'->>'name'='A')) from jsonb_array_elements(j->'leaderboard') r),j::text;
 -- Students never see who is away.
 assert public.quiz_live_student_state_secure(sid,b,'wb')::text not like '%away%';
 assert public.quiz_live_presence(sid,a,'wa',false)->>'ok'='true';
 assert not (select bool_or((r->>'away')::boolean) from jsonb_array_elements(public.quiz_live_teacher_state(sid)->'leaderboard') r);
 assert public.quiz_live_end(sid)->>'ok'='true';
 assert public.quiz_live_presence(sid,a,'wa',true)->>'error'='SESSION_NOT_FOUND','no reports after the end';
 assert has_function_privilege('anon','public.quiz_live_presence(uuid,uuid,text,boolean)','execute');
end;$$;
select 'PASS: quiz away flag reported by the player, visible to the owner only, cleared on return' as result;
