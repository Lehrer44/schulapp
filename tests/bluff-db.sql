-- Dedicated EMPTY database only. Never run this fixture on a Supabase project.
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
\ir ../supabase/bluff.sql
\ir ../supabase/bluff_library.sql
\ir ../supabase/bluff_flow.sql
\ir ../supabase/bluff_reveal.sql
\ir ../supabase/bluff_uppercase.sql
\ir ../supabase/bluff_voting.sql
\ir ../supabase/bluff_shuffle.sql
\ir ../supabase/player_kick.sql

create table private.bluff_test_fixture(sid uuid,a uuid,b uuid,c uuid,owner_id uuid);
-- Full two-round game, secrets, duplicates, scores, identity and stale controls.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid;a uuid;b uuid;c uuid;j jsonb;st jsonb;truth uuid;fake uuid;other uuid;cnt integer;rev integer;answer text; qid bigint;sid2 uuid;duplicate_id bigint;
begin
 insert into auth.users(id) values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 assert jsonb_array_length(public.bluff_question_list()->'questions')=10;
 assert public.bluff_create(11,null)->>'error'='NOT_ENOUGH_QUESTIONS';
 assert public.bluff_create(2,array[1::bigint,1::bigint])->>'error'='INVALID_SELECTION';
 j:=public.bluff_question_save(null,'Welche Testfrage ist das?','Testlösung','Test','https://example.org');qid:=(j->>'id')::bigint;
 assert j->>'ok'='true';
 j:=public.bluff_question_save(null,'Welche Testfrage ist das?','Doppelte Lösung','Test','');duplicate_id:=(j->>'id')::bigint;
 assert public.bluff_create(2,array[qid,duplicate_id])->>'error'='INVALID_SELECTION';
 assert public.bluff_create(12,null)->>'error'='NOT_ENOUGH_QUESTIONS';
 assert public.bluff_question_delete(duplicate_id)->>'ok'='true';
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.bluff_question_save(qid,'Angriff auf fremde Frage','X','','')->>'error'='NOT_OWNER';
 assert public.bluff_create(1,array[qid])->>'error'='INVALID_SELECTION';
 assert public.bluff_question_delete(qid)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.bluff_create(2,array[qid,1::bigint]);sid:=(j->>'session_id')::uuid;assert j->>'ok'='true',j::text;
 assert (select count(distinct question)=2 from private.bluff_rounds where session_id=sid);
 assert public.bluff_host_action(sid,0,'lobby','start')->>'error'='NEED_TWO_PLAYERS';
 assert public.classroom_resolve_code(j->>'join_code','bluff')->'kinds'='["bluff"]'::jsonb;
 st:=public.bluff_join(j->>'join_code','Ada',repeat('a',64));a:=(st->>'player_id')::uuid;assert st->>'ok'='true';
 assert public.bluff_join(j->>'join_code','ada',repeat('b',64))->>'error'='NAME_TAKEN';
 st:=public.bluff_join(j->>'join_code','Ben',repeat('b',64));b:=(st->>'player_id')::uuid;
 st:=public.bluff_join(j->>'join_code','Cleo',repeat('c',64));c:=(st->>'player_id')::uuid;
 assert public.bluff_player_state(sid,a,repeat('x',64))->>'error'='INVALID_PARTICIPANT_TOKEN';
 st:=public.bluff_player_state(sid,a,repeat('a',64));assert st->'question'='null'::jsonb;assert st->'correct_answer'='null'::jsonb;
 assert public.bluff_host_action(sid,0,'lobby','start')->>'ok'='true';
 assert public.bluff_join(j->>'join_code','Late',repeat('d',64))->>'error'='GAME_ALREADY_STARTED';
 assert public.bluff_join(j->>'join_code','Ada',repeat('a',64))->>'ok'='true';
 -- Editing the source after start never changes a stored round.
 perform public.bluff_question_save(qid,'Geänderte Testfrage','Neue Lösung','','');
 assert (select correct_answer='Testlösung' from private.bluff_rounds where session_id=sid and round_index=0);
 assert public.bluff_player_state(sid,a,repeat('a',64))->>'phase'='bluff';
 assert public.bluff_host_action(sid,0,'bluff','start_vote')->>'error'='INVALID_ACTION';
 assert public.bluff_submit(sid,a,repeat('a',64),0,' Testlösung ')->>'error'='ANSWER_MATCHES_TRUTH';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Alte Erfindung')->>'ok'='true';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Erfundene Lösung')->>'ok'='true';
 assert public.bluff_submit(sid,b,repeat('b',64),0,'erfundene  Lösung!')->>'ok'='true';
 assert public.bluff_submit(sid,c,repeat('c',64),0,'Andere Erfindung')->>'ok'='true';
 st:=public.bluff_player_state(sid,a,repeat('a',64));assert jsonb_array_length(st->'entries')=0;assert st->'own_entry'->>'answer'='ERFUNDENE LÖSUNG';assert st->'correct_answer'='null'::jsonb;
 assert jsonb_array_length(public.bluff_host_state(sid)->'entries')=0;assert public.bluff_host_state(sid)->'options'='[]'::jsonb;
 assert public.bluff_host_action(sid,0,'bluff','timer',5)->>'ok'='true';
 update private.bluff_sessions set deadline=clock_timestamp()-interval '1 second' where id=sid;
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Zu spät')->>'error'='TIME_EXPIRED';
 assert public.bluff_host_action(sid,0,'bluff','expire')->>'ok'='true';
 assert public.bluff_host_state(sid)->>'phase'='bluff';
 assert public.bluff_host_action(sid,0,'bluff','show_answers')->>'ok'='true';
 -- Showing the answers opens the vote at once.
 assert public.bluff_host_state(sid)->>'phase'='vote';
 select id into truth from private.bluff_options where session_id=sid and round_index=0 and is_truth;
 select id into fake from private.bluff_options where session_id=sid and round_index=0 and cardinality(author_ids)=2;
 assert (select count(*)=3 from private.bluff_options where session_id=sid and round_index=0);
 assert (select count(*)=1 from private.bluff_options where session_id=sid and round_index=0 and is_truth);
 st:=public.bluff_player_state(sid,c,repeat('c',64));assert not(st->'options'->0?'is_truth');assert not(st->'options'->0?'authors');assert not(st->'options'->0?'voters');
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Zu spät geändert')->>'error'='PHASE_CHANGED';
 assert public.bluff_host_action(sid,0,'vote','start_vote')->>'error'='INVALID_ACTION';
 assert public.bluff_vote(sid,a,repeat('a',64),0,fake)->>'error'='OWN_VOTE_FORBIDDEN';
 assert public.bluff_vote(sid,b,repeat('b',64),0,fake)->>'error'='OWN_VOTE_FORBIDDEN';
 assert public.bluff_vote(sid,a,repeat('a',64),0,truth)->>'ok'='true';
 assert public.bluff_vote(sid,a,repeat('a',64),0,truth)->>'ok'='true';
 assert public.bluff_vote(sid,a,repeat('a',64),0,fake)->>'error'='OWN_VOTE_FORBIDDEN';
 assert public.bluff_vote(sid,b,repeat('b',64),0,truth)->>'ok'='true';
 -- A vote can be changed until the host closes the voting; only the last choice counts.
 assert public.bluff_vote(sid,c,repeat('c',64),0,truth)->>'ok'='true';
 assert public.bluff_vote(sid,c,repeat('c',64),0,fake)->>'ok'='true';
 assert (select count(*)=1 and bool_and(option_id=fake) from private.bluff_votes where session_id=sid and player_id=c);
 assert public.bluff_host_action(sid,0,'vote','reveal')->>'ok'='true';
 assert public.bluff_vote(sid,c,repeat('c',64),0,truth)->>'error'='PHASE_CHANGED';
 assert public.bluff_host_state(sid)->>'phase'='leaderboard';
 st:=public.bluff_player_state(sid,a,repeat('a',64));assert (select count(*)=3 from jsonb_array_elements(st->'options') o where (o->>'revealed')::boolean);
 assert (select bool_and(o?'authors' and o?'voters' and o?'is_truth') from jsonb_array_elements(st->'options') o);
 assert public.bluff_host_action(sid,0,'vote','reveal')->>'error'='PHASE_CHANGED';
 assert (select score=3 from private.bluff_players where id=a);assert (select score=3 from private.bluff_players where id=b);assert (select score=0 from private.bluff_players where id=c);
 assert public.bluff_host_action(sid,0,'reveal','reveal_next',null,3)->>'error'='PHASE_CHANGED';
 assert (select sum(score)=6 from private.bluff_players where session_id=sid);
 assert public.bluff_host_action(sid,0,'leaderboard','next')->>'ok'='true';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Stale')->>'error'='PHASE_CHANGED';
 assert public.bluff_host_state(sid)->>'phase'='bluff';
 assert public.bluff_host_action(sid,1,'bluff','open_vote')->>'error'='NO_BLUFFS';
 assert public.bluff_submit(sid,a,repeat('a',64),1,'Erfundene Antwort')->>'ok'='true';
 -- One answer is enough to show the answers; the others vote without a bluff of their own.
 assert public.bluff_host_action(sid,1,'bluff','show_answers')->>'ok'='true';
 assert public.bluff_host_state(sid)->>'phase'='vote';
 assert public.bluff_submit(sid,b,repeat('b',64),1,'Erfundene Antwort')->>'error'='PHASE_CHANGED';
 assert (select count(*)=2 from private.bluff_options where session_id=sid and round_index=1);
 assert public.bluff_host_action(sid,1,'vote','timer',5)->>'ok'='true';
 update private.bluff_sessions set deadline=clock_timestamp()-interval '1 second' where id=sid;
 assert public.bluff_vote(sid,b,repeat('b',64),1,truth)->>'error'='TIME_EXPIRED';
 assert public.bluff_host_action(sid,1,'vote','expire')->>'ok'='true';
 assert public.bluff_host_state(sid)->>'phase'='leaderboard';
 st:=public.bluff_host_state(sid);assert (select bool_and((o->>'revealed')::boolean) from jsonb_array_elements(st->'options') o);
 assert public.bluff_host_action(sid,1,'leaderboard','next')->>'ok'='true';
 assert public.bluff_player_state(sid,a,repeat('a',64))->>'phase'='ended';
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.bluff_host_state(sid)->>'error'='NOT_OWNER';assert public.bluff_host_action(sid,1,'ended','end')->>'error'='NOT_OWNER';
 assert not has_function_privilege('anon','public.bluff_question_list()','execute');
 assert not has_function_privilege('authenticated','private.bluff_state(uuid,uuid,boolean)','execute');
 assert not has_table_privilege('anon','private.bluff_rounds','select');assert not has_table_privilege('authenticated','private.bluff_votes','select');
 assert has_table_privilege('anon','public.bluff_live_signals','select');assert not has_table_privilege('anon','public.bluff_live_signals','update');
 insert into private.bluff_test_fixture values(sid,a,b,c,owner_id);
end;$$;
-- Execute secure endpoints under the actual anonymous role, not only as database owner.
grant usage on schema private to anon,authenticated;
grant select on private.bluff_test_fixture to anon;
set role anon;
do $$declare f record;s jsonb;begin
 select * into f from private.bluff_test_fixture;
 s:=public.bluff_player_state(f.sid,f.a,repeat('a',64));assert s->>'ok'='true';
 begin perform public.bluff_host_state(f.sid);raise exception 'Anonymous host API should fail';exception when insufficient_privilege then null;end;
 begin perform correct_answer from private.bluff_rounds;raise exception 'Private answer read should fail';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select 'PASS: complete Bluff rounds, duplicate answers, secrets, timer expiry, server scoring, stale actions, tokens, ownership, anonymous RLS' as result;

-- Library lifecycle, stable saved copies and per-account starter edits/hiding.
do $$declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();qid bigint;saved uuid;sid uuid;j jsonb;begin
 insert into auth.users(id) values(a),(b);
 perform set_config('request.jwt.claim.sub',a::text,false);
 assert public.bluff_quiz_save(null,'',array[1::bigint])->>'error'='INVALID_NAME';
 assert public.bluff_quiz_save(null,'Invalid',array[999999::bigint])->>'error'='INVALID_SELECTION';
 assert public.bluff_quiz_save(null,'Invalid',array[]::bigint[])->>'error'='INVALID_SELECTION';
 assert public.bluff_quiz_save(null,'Invalid',array[1::bigint,1::bigint])->>'error'='INVALID_SELECTION';
 j:=public.bluff_question_save(1,'Meine persönlich geänderte Startfrage?','Meine Lösung','','');qid:=(j->>'id')::bigint;
 assert qid<>1;
 assert not exists(select 1 from jsonb_array_elements(public.bluff_question_list()->'questions') q where q->>'id'='1');
 saved:=(public.bluff_quiz_save(null,'Mein Quiz',array[qid,2::bigint])->>'id')::uuid;assert saved is not null;
 assert jsonb_array_length(public.bluff_quiz_list()->'quizzes')=1;
 assert public.bluff_question_delete(qid)->>'ok'='true';
 assert public.bluff_question_delete(2)->>'ok'='true';
 assert public.bluff_create(9,null)->>'error'='NOT_ENOUGH_QUESTIONS';
 assert public.bluff_create(1,array[2::bigint])->>'error'='INVALID_SELECTION';
 -- Removed bank questions remain playable and editable in the saved game.
 assert public.bluff_quiz_save(saved,'Umbenannt',array[qid,2::bigint])->>'ok'='true';
 sid:=(public.bluff_quiz_start(saved)->>'session_id')::uuid;
 assert (select round_count=2 from private.bluff_sessions where id=sid);
 assert (select correct_answer='Meine Lösung' from private.bluff_rounds where session_id=sid and round_index=0);
 perform set_config('request.jwt.claim.sub',b::text,false);
 assert jsonb_array_length(public.bluff_question_list()->'questions')=10;
 assert jsonb_array_length(public.bluff_quiz_list()->'quizzes')=0;
 assert public.bluff_quiz_start(saved)->>'error'='NOT_OWNER';
 assert public.bluff_quiz_save(saved,'Fremdes Quiz',array[3::bigint])->>'error'='NOT_OWNER';
 assert public.bluff_quiz_delete(saved)->>'error'='NOT_OWNER';
 assert public.bluff_quiz_save(null,'Fremde Frage',array[qid])->>'error'='INVALID_SELECTION';
 perform set_config('request.jwt.claim.sub',a::text,false);
 assert public.bluff_quiz_delete(saved)->>'ok'='true';
 assert jsonb_array_length(public.bluff_quiz_list()->'quizzes')=0;
 assert not has_function_privilege('anon','public.bluff_quiz_list()','execute');
 assert not has_function_privilege('authenticated','private.bluff_create_saved(jsonb)','execute');
 assert not has_table_privilege('authenticated','private.bluff_quizzes','select');
 assert not has_table_privilege('anon','private.bluff_hidden_questions','select');
 perform set_config('request.jwt.claim.sub','',false);
 assert public.bluff_quiz_list()->>'error'='NOT_AUTHENTICATED';
 assert public.bluff_quiz_start(saved)->>'error'='NOT_AUTHENTICATED';
end;$$;
select 'PASS: named quiz CRUD, private starter edits/deletions, saved snapshots, random selection and cross-account isolation' as result;

-- Mixed case APIs, Unicode, legacy sessions, length expansion and secret-safe display.
do $$declare owner_id uuid:=gen_random_uuid();qid bigint;sid uuid;a uuid;b uuid;j jsonb;st jsonb;begin
 assert private.bluff_upper('Straße, öl & grüße 42!')='STRASSE, ÖL & GRÜSSE 42!';
 assert private.bluff_upper(U&'gru\0308sse')='GRÜSSE';
 assert not has_function_privilege('anon','private.bluff_upper(text)','execute');
 assert not has_function_privilege('authenticated','private.bluff_upper(text)','execute');
 insert into auth.users(id) values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 qid:=(public.bluff_question_save(null,'Welche Schreibweise ist die richtige?','Straße','','')->>'id')::bigint;
 j:=public.bluff_create(1,array[qid]);sid:=(j->>'session_id')::uuid;
 a:=(public.bluff_join(j->>'join_code','Ada',repeat('a',64))->>'player_id')::uuid;
 b:=(public.bluff_join(j->>'join_code','Ben',repeat('b',64))->>'player_id')::uuid;
 assert public.bluff_host_action(sid,0,'lobby','start')->>'ok'='true';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'strasse')->>'error'='ANSWER_MATCHES_TRUTH';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'straße')->>'error'='ANSWER_MATCHES_TRUTH';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'grüße aus köln')->>'ok'='true';
 assert (select answer='GRÜSSE AUS KÖLN' from private.bluff_entries where session_id=sid and player_id=a);
 assert public.bluff_submit(sid,a,repeat('a',64),0,repeat('x',179)||'ß')->>'error'='INVALID_ANSWER';
 assert public.bluff_submit(sid,b,repeat('b',64),0,'grüsse aus köln')->>'ok'='true';
 -- A pre-migration entry is normalized on read and grouped with the canonical answer.
 update private.bluff_entries set answer='grüße aus köln' where session_id=sid and player_id=a;
 st:=public.bluff_player_state(sid,a,repeat('a',64));
 assert st->'own_entry'->>'answer'='GRÜSSE AUS KÖLN';assert st->'correct_answer'='null'::jsonb;
 assert public.bluff_host_action(sid,0,'bluff','show_answers')->>'ok'='true';
 assert (select count(*)=2 from private.bluff_options where session_id=sid);
 -- Existing option IDs stay usable; lowercase legacy option values still render uppercase.
 update private.bluff_options set answer='Straße' where session_id=sid and is_truth;
 st:=public.bluff_player_state(sid,a,repeat('a',64));
 assert (select bool_and(o->>'answer' in ('STRASSE','GRÜSSE AUS KÖLN') and not(o?'is_truth') and not(o?'authors')) from jsonb_array_elements(st->'options') o);
 assert st->'correct_answer'='null'::jsonb;
 -- Rooms left in the former preview phase can still start the vote.
 update private.bluff_sessions set phase='answers' where id=sid;
 assert public.bluff_host_action(sid,0,'answers','start_vote')->>'ok'='true';
 assert public.bluff_host_action(sid,0,'vote','reveal')->>'ok'='true';
 assert public.bluff_host_state(sid)->>'correct_answer'='STRASSE';
end;$$;
select 'PASS: uppercase API, German Unicode, legacy display, grouped bluffs, length and secret boundaries' as result;

-- Host removes a player; the same tab may rejoin a running game with another name.
do $$
declare owner_id uuid:=gen_random_uuid(); sid uuid;code text;a uuid;b uuid;c uuid;b2 uuid;j jsonb;opt uuid;
begin
 insert into auth.users(id) values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 j:=public.bluff_create(1,null);sid:=(j->>'session_id')::uuid;code:=j->>'join_code';
 a:=(public.bluff_join(code,'Ada',repeat('a',64))->>'player_id')::uuid;
 b:=(public.bluff_join(code,'Unpassend',repeat('b',64))->>'player_id')::uuid;
 c:=(public.bluff_join(code,'Cleo',repeat('c',64))->>'player_id')::uuid;
 -- Removal in the lobby: the name becomes free again.
 assert public.classroom_kick_player('bluff',sid,c)->>'ok'='true';
 assert public.bluff_player_state(sid,c,repeat('c',64))->>'error'='INVALID_PARTICIPANT_TOKEN';
 c:=(public.bluff_join(code,'Cleo',repeat('c',64))->>'player_id')::uuid;assert c is not null;
 assert public.bluff_host_action(sid,0,'lobby','start')->>'ok'='true';
 assert public.bluff_submit(sid,b,repeat('b',64),0,'Quatsch')->>'ok'='true';
 assert public.bluff_submit(sid,a,repeat('a',64),0,'Erfindung')->>'ok'='true';
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,false);
 assert public.classroom_kick_player('bluff',sid,b)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub','',false);
 assert public.classroom_kick_player('bluff',sid,b)->>'error'='NOT_AUTHENTICATED';
 perform set_config('request.jwt.claim.sub',owner_id::text,false);
 assert public.classroom_kick_player('bluff',sid,b)->>'ok'='true';
 assert public.classroom_kick_player('bluff',sid,b)->>'ok'='true';
 assert not exists(select 1 from private.bluff_players where id=b);
 assert not exists(select 1 from private.bluff_entries where player_id=b);
 assert public.bluff_player_state(sid,b,repeat('b',64))->>'error'='INVALID_PARTICIPANT_TOKEN';
 assert jsonb_array_length(public.bluff_host_state(sid)->'players')=2;
 -- Strangers still cannot join a running game; the removed tab can, but not with a taken name.
 assert public.bluff_join(code,'Fremd',repeat('e',64))->>'error'='GAME_ALREADY_STARTED';
 assert public.bluff_join(code,'ada',repeat('b',64))->>'error'='NAME_TAKEN';
 j:=public.bluff_join(code,'Bernd',repeat('b',64));assert j->>'ok'='true',j::text;b2:=(j->>'player_id')::uuid;
 assert b2<>b;assert (select score=0 from private.bluff_players where id=b2);
 assert not exists(select 1 from private.classroom_kicked where session_id=sid and token_hash=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex'));
 assert public.bluff_join(code,'Bernd',repeat('b',64))->>'player_id'=b2::text;
 assert public.bluff_player_state(sid,b2,repeat('b',64))->>'phase'='bluff';
 -- Removing an author during the vote keeps the option; scoring ignores the removed person.
 assert public.bluff_host_action(sid,0,'bluff','show_answers')->>'ok'='true';
 select id into opt from private.bluff_options where session_id=sid and a=any(author_ids);
 assert public.bluff_vote(sid,c,repeat('c',64),0,opt)->>'ok'='true';
 assert public.classroom_kick_player('bluff',sid,a)->>'ok'='true';
 assert exists(select 1 from private.bluff_options where id=opt);
 assert public.bluff_host_action(sid,0,'vote','reveal')->>'ok'='true';
 assert (select sum(score)=0 from private.bluff_players where session_id=sid);
 assert not has_function_privilege('anon','public.classroom_kick_player(text,uuid,uuid)','execute');
 assert not has_table_privilege('anon','private.classroom_kicked','select');
 -- A finished game accepts no rejoin.
 assert public.bluff_host_action(sid,0,'leaderboard','next')->>'ok'='true';
 assert public.classroom_kick_player('bluff',sid,c)->>'ok'='true';
 assert public.bluff_join(code,'Cleo2',repeat('c',64))->>'error'='SESSION_NOT_FOUND';
end;$$;
select 'PASS: remove players in lobby, game and vote; rejoin only for the removed tab' as result;

-- Every option, the real answer included, lands on every position: 3 bluffs + truth over 400 rounds.
do $$
declare owner_id uuid:=gen_random_uuid();j jsonb;sid uuid;a uuid;b uuid;c uuid;st jsonb;i integer;k integer;truth_pos integer;hits integer[]:=array[0,0,0,0];
begin
 insert into auth.users(id) values(owner_id);perform set_config('request.jwt.claim.sub',owner_id::text,false);
 for i in 1..400 loop
  j:=public.bluff_create(1,null);sid:=(j->>'session_id')::uuid;
  a:=(public.bluff_join(j->>'join_code','Ada',repeat('a',64))->>'player_id')::uuid;
  b:=(public.bluff_join(j->>'join_code','Ben',repeat('b',64))->>'player_id')::uuid;
  c:=(public.bluff_join(j->>'join_code','Cleo',repeat('c',64))->>'player_id')::uuid;
  assert public.bluff_host_action(sid,0,'lobby','start')->>'ok'='true';
  perform public.bluff_submit(sid,a,repeat('a',64),0,'Erster Bluff');
  perform public.bluff_submit(sid,b,repeat('b',64),0,'Zweiter Bluff');
  perform public.bluff_submit(sid,c,repeat('c',64),0,'Dritter Bluff');
  assert public.bluff_host_action(sid,0,'bluff','show_answers')->>'ok'='true';
  assert (select array_agg(position order by position)=array[0,1,2,3] from private.bluff_options where session_id=sid and round_index=0);
  assert (select count(*)=1 from private.bluff_options where session_id=sid and round_index=0 and is_truth);
  assert (select bool_and(cardinality(author_ids)=1) from private.bluff_options where session_id=sid and round_index=0 and not is_truth);
  -- Players receive the options in stored order; find the truth in what they actually see.
  st:=public.bluff_player_state(sid,a,repeat('a',64));
  select position into truth_pos from private.bluff_options where session_id=sid and round_index=0 and is_truth;
  assert (st->'options'->truth_pos->>'id')::uuid=(select id from private.bluff_options where session_id=sid and round_index=0 and is_truth);
  hits[truth_pos+1]:=hits[truth_pos+1]+1;
 end loop;
 -- Expected 100 per position; 50 is far outside chance (p < 1e-7) and catches "always first".
 for k in 1..4 loop assert hits[k] between 50 and 150,'truth position distribution '||hits::text;end loop;
end;$$;
select 'PASS: real answer and bluffs are shuffled in every round' as result;
