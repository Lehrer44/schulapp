-- Dedicated EMPTY test database only. Never run this fixture on a live project.
\set ON_ERROR_STOP on
do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;end;$$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;
create schema private;
create function private.classroom_join_allowed(text) returns boolean language sql as $$select true$$;
create table public.sessions(join_code text,status text);
create table public.quiz_live_sessions(join_code text,status text);
create table private.bluff_sessions(join_code text,phase text);
create table private.yesno_sessions(join_code text,phase text);
create table private.rather_sessions(join_code text,phase text);
create table private.same_sessions(join_code text,phase text);
\ir ../supabase/closer.sql
set check_function_bodies=off;
\ir ../supabase/player_kick.sql
\ir ../supabase/quiz_presence.sql
set check_function_bodies=on;
\ir ../supabase/memo.sql

do $$declare u uuid:=gen_random_uuid();other uuid:=gen_random_uuid();sid uuid;a uuid;b uuid;c uuid;j jsonb;st jsonb;code text;ids bigint[];q bigint;img uuid;game uuid;
 png text:='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
 tasks jsonb:='[{"kind":"number","question":"Wie viele Äpfel?","answer":7,"unit":"Äpfel"},{"kind":"pin","question":"Wo lag die Banane?","x":20,"y":50,"radius":10},{"kind":"choice","question":"Welche Farbe hatte der Korb?","options":["Rot","Braun","Blau"],"correct":1},{"kind":"text","question":"zu viel","answers":["x"]}]';
begin
 insert into auth.users values(u),(other);
 assert public.memo_question_list()->>'error'='NOT_AUTHENTICATED';
 perform set_config('request.jwt.claim.sub',u::text,false);
 -- Twenty starter pictures per teacher with 3 valid tasks each; pictures are fetched one by one.
 j:=public.memo_question_list();assert jsonb_array_length(j->'questions')=20,j::text;
 assert (select seeded from private.memo_catalogs where owner_id=u)=20;
 assert (select bool_and(private.memo_clean_tasks(st.tasks)=st.tasks) from private.memo_starters st),'starter tasks are valid';
 assert public.memo_question_list()->'questions'=j->'questions','no second copy';
 assert (select bool_and(jsonb_array_length(v->'tasks')=3) from jsonb_array_elements(j->'questions') v);
 img:=(j->'questions'->0->>'image_id')::uuid;
 assert public.memo_question_image(img)->>'data' like 'data:image/png;base64,%';
 perform set_config('request.jwt.claim.sub',other::text,false);
 assert public.memo_question_image(img)->>'error'='NOT_OWNER','pictures stay with their owner';
 perform set_config('request.jwt.claim.sub',u::text,false);
 -- Validation: 1 to 3 tasks, display time 1 to 60 s, raster picture as data URL.
 assert public.memo_question_save(null,png,1.5,8,tasks)->>'error'='INVALID_TASKS';
 assert public.memo_question_save(null,png,1.5,8,'[{"kind":"choice","question":"Farbe?","options":["Rot","rot"],"correct":0}]')->>'error'='INVALID_TASKS';
 assert public.memo_question_save(null,png,1.5,8,'[{"kind":"pin","question":"Wo?","x":120,"y":5,"radius":5}]')->>'error'='INVALID_TASKS';
 assert public.memo_question_save(null,png,1.5,0,tasks-3)->>'error'='INVALID_SECONDS';
 assert public.memo_question_save(null,'data:image/svg+xml;base64,PHN2Zz4=',1.5,5,tasks-3)->>'error'='INVALID_IMAGE';
 assert public.memo_question_save(null,null,1.5,5,tasks-3)->>'error'='INVALID_IMAGE';
 j:=public.memo_question_save(null,png,1.5,5,tasks-3);assert j->>'ok'='true',j::text;q:=(j->>'id')::bigint;
 -- Editing without a new picture keeps the picture; replacing it removes the unused old one.
 select image_id into img from private.memo_questions where id=q;
 assert public.memo_question_save(q,null,1.5,4,tasks-3)->>'ok'='true';
 assert (select image_id=img and seconds=4 from private.memo_questions where id=q);
 assert public.memo_question_save(q,png,1.5,4,tasks-3)->>'ok'='true';
 assert not exists(select 1 from private.memo_images where id=img),'old picture removed';
 perform set_config('request.jwt.claim.sub',other::text,false);
 assert public.memo_question_save(q,null,1.5,4,tasks-3)->>'error'='NOT_OWNER';
 assert public.memo_question_delete(q)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub',u::text,false);
 -- A saved game keeps its copy (and picture) after the bank entry is deleted.
 j:=public.memo_quiz_save(null,'Obst',array[q]);assert j->>'ok'='true',j::text;
 select id into game from private.memo_quizzes where owner_id=u;
 select image_id into img from private.memo_questions where id=q;
 assert public.memo_question_delete(q)->>'ok'='true';
 assert exists(select 1 from private.memo_images where id=img),'picture still used by the saved game';
 assert public.memo_question_image(img)->>'ok'='true';
 assert public.memo_create(21,null)->>'error'='NOT_ENOUGH_QUESTIONS';
 assert public.memo_create(31,null)->>'error'='INVALID_ROUND_COUNT';

 -- Game: picture visible, then hidden, answers, reveal.
 j:=public.memo_quiz_start(game);sid:=(j->>'session_id')::uuid;code:=j->>'join_code';
 assert public.classroom_resolve_code(code,null)->'kinds' ? 'memo';
 assert public.memo_host_action(sid,0,'lobby','start')->>'error'='NEED_PLAYERS';
 j:=public.memo_join(code,'Ada',repeat('a',64));assert j->>'ok'='true',j::text;a:=(j->>'player_id')::uuid;
 b:=(public.memo_join(code,'Ben',repeat('b',64))->>'player_id')::uuid;
 c:=(public.memo_join(code,'Cem',repeat('c',64))->>'player_id')::uuid;
 assert public.memo_join(code,'ada',repeat('d',64))->>'error'='NAME_TAKEN';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'error'='IMAGE_HIDDEN';
 st:=public.memo_player_state(sid,a,repeat('a',64));assert st->>'phase'='lobby' and st->'tasks'='null'::jsonb;
 assert public.memo_host_action(sid,0,'lobby','start')->>'ok'='true';
 st:=public.memo_player_state(sid,a,repeat('a',64));assert st->>'phase'='show' and (st->>'seconds')::integer=4,st::text;
 assert (st->>'show_until')::timestamptz>(st->>'now')::timestamptz;
 -- Tasks without solutions while playing.
 assert not (st->'tasks'->0 ? 'answer') and not (st->'tasks'->1 ? 'x') and not (st->'tasks'->2 ? 'correct'),st::text;
 assert st->'tasks'->2->'options'='["Rot","Braun","Blau"]'::jsonb and st->'tasks'->0->>'unit'='Äpfel';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'data'=png;
 assert public.memo_player_image(sid,a,repeat('b',64))->>'error'='INVALID_PARTICIPANT_TOKEN';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["7",null,1]')->>'error'='PHASE_CHANGED','no answers while the picture is visible';
 assert public.memo_host_action(sid,0,'show','hide')->>'ok'='true';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'error'='IMAGE_HIDDEN';
 assert public.memo_host_image(sid)->>'error'='IMAGE_HIDDEN';
 -- Answers: invalid values are refused, partial answers are fine, changes until the reveal.
 assert public.memo_answer(sid,a,repeat('a',64),0,'["sieben",null,1]')->>'error'='INVALID_ANSWER';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["7",{"x":150,"y":1},1]')->>'error'='INVALID_ANSWER';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["7",null,5]')->>'error'='INVALID_ANSWER';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["7",null]')->>'error'='INVALID_ANSWER';
 assert public.memo_answer(sid,a,repeat('a',64),0,'[null,null,null]')->>'error'='INVALID_ANSWER';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["6",{"x":50,"y":50},0]')->>'ok'='true';
 assert public.memo_answer(sid,a,repeat('a',64),0,'["7",{"x":25,"y":53},1]')->>'ok'='true';
 assert public.memo_answer(sid,b,repeat('b',64),0,'["9",{"x":40,"y":60},2]')->>'ok'='true';
 assert public.memo_answer(sid,c,repeat('c',64),0,'["8",{"x":45,"y":50},null]')->>'ok'='true';
 st:=public.memo_player_state(sid,b,repeat('b',64));assert st->'results'='[]'::jsonb and st->'own_answers'->>0='9';
 -- Second chance: the same picture once more; answers stay.
 assert public.memo_host_action(sid,0,'answer','reshow')->>'ok'='true';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'ok'='true';
 -- The picture time runs out by itself (simulated here).
 update private.memo_sessions set show_until=clock_timestamp()-interval '1 second' where id=sid;
 st:=public.memo_host_state(sid);assert st->>'phase'='answer',st::text;
 assert public.memo_host_action(sid,0,'answer','reveal')->>'ok'='true';
 st:=public.memo_host_state(sid);
 -- Ada: 7 exact (3) + pin inside (3) + correct choice (3). Ben: 9 vs Cem 8: Cem closest miss (1); pin: Ben 20/1.5 away, Cem 25 → Ben 1.
 assert (select (r->'points')::text from jsonb_array_elements(st->'results') r where r->>'name'='Ada')='[3, 3, 3]',st::text;
 assert (select (r->'points')::text from jsonb_array_elements(st->'results') r where r->>'name'='Ben')='[0, 1, 0]',st::text;
 assert (select (r->'points')::text from jsonb_array_elements(st->'results') r where r->>'name'='Cem')='[1, 0, 0]',st::text;
 assert st->'tasks'->0->>'answer'='7' and st->'tasks'->2->>'correct'='1','solutions after the reveal';
 assert (select score from private.memo_players where id=a)=9;
 assert public.memo_player_state(sid,c,repeat('c',64))->'own_points'='[1, 0, 0]'::jsonb;
 assert public.memo_player_image(sid,c,repeat('c',64))->>'ok'='true','picture again at the reveal';
 assert public.memo_host_action(sid,0,'reveal','next')->>'ok'='true';
 assert public.memo_host_state(sid)->>'phase'='ended';
end;$$;
select 'PASS: Merken: starter pictures, validation, owner checks, saved copies, timing, hidden picture, answers, second chance, scoring' as result;

do $$declare u uuid:=gen_random_uuid();sid uuid;code text;a uuid;b uuid;j jsonb;
begin
 insert into auth.users values(u);perform set_config('request.jwt.claim.sub',u::text,false);
 j:=public.memo_create(1,null);sid:=(j->>'session_id')::uuid;code:=j->>'join_code';
 a:=(public.memo_join(code,'Ada',repeat('a',64))->>'player_id')::uuid;b:=(public.memo_join(code,'Ben',repeat('b',64))->>'player_id')::uuid;
 -- Display only on the projector: devices never get the picture, the projector does; and the other way round.
 assert public.memo_host_action(sid,0,'lobby','display-beamer')->>'ok'='true';
 assert public.memo_host_action(sid,0,'lobby','start')->>'ok'='true';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'error'='IMAGE_HIDDEN';
 assert public.memo_host_image(sid)->>'ok'='true';
 assert public.memo_host_action(sid,0,'show','display-devices')->>'ok'='true';
 assert public.memo_host_image(sid)->>'error'='IMAGE_HIDDEN';
 assert public.memo_player_image(sid,a,repeat('a',64))->>'ok'='true';
 assert public.memo_host_state(sid)->>'display'='devices';
 -- Away marker and removing a player, with rejoin of the same tab under another name.
 assert public.classroom_presence('memo',sid,a,repeat('a',64),true)->>'ok'='true';
 assert public.classroom_presence_list('memo',sid)->'away'=jsonb_build_array(a);
 assert public.classroom_kick_player('memo',sid,b)->>'ok'='true';
 assert public.memo_player_state(sid,b,repeat('b',64))->>'error'='INVALID_PARTICIPANT_TOKEN';
 j:=public.memo_join(code,'Bea',repeat('b',64));assert j->>'ok'='true',j::text;
 assert public.memo_join(code,'Neu',repeat('e',64))->>'error'='GAME_ALREADY_STARTED';
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.memo_host_state(sid)->>'error'='NOT_OWNER';
 assert public.memo_host_image(sid)->>'error'='NOT_OWNER';
 assert not has_function_privilege('anon','public.memo_host_state(uuid)','execute');
 assert not has_function_privilege('anon','public.memo_host_image(uuid)','execute');
 assert not has_function_privilege('anon','public.memo_question_image(uuid)','execute');
 assert has_function_privilege('anon','public.memo_player_image(uuid,uuid,text)','execute');
 assert not has_table_privilege('anon','private.memo_images','select');
end;$$;
select 'PASS: Merken: projector/device display, away marker, removing and rejoining, privileges' as result;

do $$declare old uuid:=gen_random_uuid();n integer;
begin
 -- An account from before the starter table (two starters received) gets exactly the new ones, once.
 insert into auth.users values(old);insert into private.memo_catalogs(owner_id,seeded) values(old,2);
 perform set_config('request.jwt.claim.sub',old::text,false);
 assert jsonb_array_length(public.memo_question_list()->'questions')=18;
 assert jsonb_array_length(public.memo_question_list()->'questions')=18,'no duplicates';
 assert (select seeded from private.memo_catalogs where owner_id=old)=20;
 -- A starter added later reaches existing accounts on their next visit.
 insert into private.memo_starters select 1000,data,aspect,seconds,tasks from private.memo_starters where sort=3;
 assert jsonb_array_length(public.memo_question_list()->'questions')=19;
 delete from private.memo_starters where sort=1000;
end;$$;
select 'PASS: Merken: starter pictures are delivered once to new and existing accounts' as result;
