-- Run after quiz-modes-db.sql (same dedicated EMPTY test database). Never run on a Supabase project.
\set ON_ERROR_STOP on
create table if not exists private.participant_credentials(participant_id uuid primary key,kind text not null,token_hash text not null);
-- player_kick.sql also redefines the party games' join functions; their tables are not part of this fixture.
set check_function_bodies=off;
\ir ../supabase/player_kick.sql
set check_function_bodies=on;

-- Removing the person who is currently called in a buzzer round calls the next entry.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); j jsonb; rb uuid;
begin
 insert into auth.users values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.quiz_live_create('{"title":"Kick","rules_version":1,"questions":[{"type":"shortanswer","text":"Frage","answers":["4"],"points":5,"playMode":"buzzer"}]}');
 assert (j->>'ok')::boolean,j::text;sid:=(j->>'session_id')::uuid;
 insert into public.quiz_live_participants(id,session_id,name) values(a,sid,'Unpassend'),(b,sid,'B'),(c,sid,'C');
 insert into private.test_tokens values(a,'ka'),(b,'kb'),(c,'kc');
 insert into private.participant_credentials values(a,'quiz','x'),(b,'quiz','y');
 assert public.quiz_live_start(sid)->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,a,0,'{"buzz":true}','ka')->>'ok'='true';
 assert public.quiz_live_submit_response_secure(sid,b,0,'{"buzz":true}','kb')->>'ok'='true';
 select id into rb from public.quiz_live_responses where session_id=sid and participant_id=b;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.classroom_kick_player('quiz',sid,a)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub',owner_id::text,false);
 assert public.classroom_kick_player('quiz',sid,a)->>'ok'='true';
 assert public.classroom_kick_player('quiz',sid,a)->>'ok'='true';
 assert not exists(select 1 from public.quiz_live_participants where id=a);
 assert not exists(select 1 from public.quiz_live_responses where participant_id=a);
 assert not exists(select 1 from private.participant_credentials where participant_id=a);
 assert exists(select 1 from private.participant_credentials where participant_id=b);
 assert (select question_states->0->>'active_response_id'=rb::text from public.quiz_live_sessions where id=sid);
 assert jsonb_array_length(public.quiz_live_teacher_state(sid)->'leaderboard')=2;
 assert public.quiz_live_judge_entry(sid,0,rb,true)->>'ok'='true';
 -- Removing someone who is not being called changes nothing else.
 assert public.classroom_kick_player('quiz',sid,c)->>'ok'='true';
 assert (select question_states->0->>'winner_id'=b::text from public.quiz_live_sessions where id=sid);
 assert not has_function_privilege('anon','public.classroom_kick_player(text,uuid,uuid)','execute');
 assert has_function_privilege('authenticated','public.classroom_kick_player(text,uuid,uuid)','execute');
end;$$;
select 'PASS: classic quiz removes participants, credentials and responses; buzzer calls the next entry' as result;
