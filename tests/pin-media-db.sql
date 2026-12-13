-- Run after quiz-modes-db.sql, supabase/quiz_pin.sql and supabase/quiz_pin_media.sql (same dedicated EMPTY test database).
\set ON_ERROR_STOP on
-- The student state carries only a fingerprint; the picture comes once from quiz_live_pin_media.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid; a uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); j jsonb; pic text:='data:image/png;base64,'||repeat('QUJD',2000);
begin
 insert into auth.users values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.quiz_live_create(jsonb_build_object('title','Pin','rules_version',1,'questions',jsonb_build_array(
  jsonb_build_object('type','pin','text','Wo?','points',3,'pinAspect',2,'pinTarget',jsonb_build_object('x',50,'y',50,'radius',10),'media',jsonb_build_object('type','image','name','Karte.png','data',pic)),
  jsonb_build_object('type','truefalse','text','Zweite','points',1,'correct',true))));
 assert (j->>'ok')::boolean,j::text;sid:=(j->>'session_id')::uuid;
 insert into public.quiz_live_participants(id,session_id,name) values(a,sid,'A');
 insert into private.test_tokens values(a,'pa');
 assert public.quiz_live_pin_media(sid,a,'pa',0)->>'error'='QUESTION_NOT_ACTIVE','not before the start';
 assert public.quiz_live_start(sid)->>'ok'='true';
 j:=public.quiz_live_student_state_secure(sid,a,'pa');
 assert not (j->'question' ? 'media'),'no picture in the polled state';
 assert j->'question'->>'media_id'=md5(pic) and j->'question'->>'media_name'='Karte.png',j::text;
 assert not (j->'question' ? 'pinTarget'),'solution stays hidden';
 assert length(j::text)<1000,'polled state stays small';
 j:=public.quiz_live_pin_media(sid,a,'pa',0);
 assert j->>'ok'='true' and j->'media'->>'data'=pic and j->>'media_id'=md5(pic),j::text;
 assert not (j ? 'pinTarget') and not (j->'media' ? 'pinTarget');
 assert public.quiz_live_pin_media(sid,a,'wrong',0)->>'error'='INVALID_PARTICIPANT_TOKEN';
 insert into private.test_tokens values(stranger,'ps');
 assert public.quiz_live_pin_media(sid,stranger,'ps',0)->>'error'='SESSION_NOT_FOUND','only participants of this session';
 assert public.quiz_live_pin_media(sid,a,'pa',1)->>'error'='QUESTION_NOT_ACTIVE','only the current question';
 assert public.quiz_live_reveal_question(sid,0)->>'ok'='true';
 assert public.quiz_live_navigate(sid,1)->>'ok'='true';
 assert public.quiz_live_pin_media(sid,a,'pa',1)->>'error'='NO_MEDIA','no picture for other question types';
 assert has_function_privilege('anon','public.quiz_live_pin_media(uuid,uuid,text,integer)','execute');
end;$$;
select 'PASS: pin picture once per question, fingerprint in the state, participants and current question only' as result;
