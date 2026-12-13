-- Run after closer-db.sql in the same dedicated EMPTY test database.
\set ON_ERROR_STOP on
\ir ../supabase/closer_maps.sql
-- Map questions: places instead of numbers, distance in km, the same 3/2/1 scoring, no early distances.
do $$declare u uuid:=gen_random_uuid();other uuid:=gen_random_uuid();sid uuid;code text;a uuid;b uuid;c uuid;d uuid;j jsonb;st jsonb;q bigint;n bigint;
begin
 insert into auth.users values(u),(other);perform set_config('request.jwt.claim.sub',u::text,false);
 j:=public.closer_question_list();
 assert (select count(*) from jsonb_array_elements(j->'questions') v where v->>'kind'='map')=10,'ten map starters';
 assert (select count(*) from jsonb_array_elements(j->'questions') v where v->>'kind'='number')=10,'number starters stay';
 assert (select (v->>'lat')::numeric=52.52 and v->'view'->>'zoom'='5' from jsonb_array_elements(j->'questions') v where v->>'question'='Wo liegt Berlin?');
 assert jsonb_array_length(public.closer_question_list()->'questions')=20,'seeded only once';
 -- Validation.
 assert public.closer_map_question_save(null,'Wo?',52,13,null)->>'error'='INVALID_QUESTION';
 assert public.closer_map_question_save(null,'Wo liegt der Testort?',95,13,null)->>'error'='INVALID_PLACE';
 assert public.closer_map_question_save(null,'Wo liegt der Testort?',52,200,null)->>'error'='INVALID_PLACE';
 assert public.closer_map_question_save(null,'Wo liegt der Testort?',52,13,'{"lat":50,"lng":10,"zoom":40}')->>'error'='INVALID_VIEW';
 assert public.closer_map_question_save(null,'Wo liegt der Testort?',52,13,'{"lat":"x","lng":10,"zoom":4}')->>'error'='INVALID_VIEW';
 j:=public.closer_map_question_save(null,'Wo liegt München?',48.1374,11.5755,'{"lat":51,"lng":10,"zoom":5}');assert j->>'ok'='true',j::text;q:=(j->>'id')::bigint;
 j:=public.closer_question_save(null,'Wie viele Seiten hat das Kartenbuch?','100','Seiten');n:=(j->>'id')::bigint;
 perform set_config('request.jwt.claim.sub',other::text,false);
 assert public.closer_map_question_save(q,'Fremde Frage ändern?',1,1,null)->>'error'='NOT_OWNER';
 perform set_config('request.jwt.claim.sub',u::text,false);
 -- A game with the map question first and a number question second.
 j:=public.closer_create(2,array[q,n]);sid:=(j->>'session_id')::uuid;code:=j->>'join_code';assert j->>'ok'='true',j::text;
 a:=(public.closer_join(code,'Ada',repeat('a',64))->>'player_id')::uuid;b:=(public.closer_join(code,'Ben',repeat('b',64))->>'player_id')::uuid;
 c:=(public.closer_join(code,'Cleo',repeat('c',64))->>'player_id')::uuid;d:=(public.closer_join(code,'Dora',repeat('d',64))->>'player_id')::uuid;
 assert public.closer_host_action(sid,0,'lobby','start')->>'ok'='true';
 st:=public.closer_player_state(sid,a,repeat('a',64));
 assert st->>'kind'='map' and (st->'view'->>'zoom')::numeric=5 and st->'target'='null'::jsonb and st->'answer'='null'::jsonb,st::text;
 assert not (st::text like '%48.1374%'),'the solution never reaches players before the reveal';
 -- Number guesses are refused for a map question and the other way round.
 assert public.closer_guess(sid,a,repeat('a',64),0,'5')->>'error'='INVALID_GUESS';
 assert public.closer_map_guess(sid,a,repeat('a',64),0,95,10)->>'error'='INVALID_GUESS';
 assert public.closer_map_guess(sid,a,repeat('x',64),0,48,11)->>'error'='INVALID_PARTICIPANT_TOKEN';
 assert public.closer_map_guess(sid,a,repeat('a',64),0,52.52,13.405)->>'ok'='true';   -- Berlin, about 504 km
 assert public.closer_map_guess(sid,a,repeat('a',64),0,48.2082,16.3738)->>'ok'='true'; -- changed to Vienna, about 355 km
 assert public.closer_map_guess(sid,b,repeat('b',64),0,48.1351,11.582)->>'ok'='true';  -- in Munich
 assert public.closer_map_guess(sid,c,repeat('c',64),0,50.1109,8.6821)->>'ok'='true';  -- Frankfurt, about 304 km
 assert public.closer_map_guess(sid,d,repeat('d',64),0,53.5511,9.9937)->>'ok'='true';  -- Hamburg, about 612 km
 -- Before the reveal: own pin yes, own distance no, nobody's guesses.
 st:=public.closer_player_state(sid,a,repeat('a',64));
 assert (st->'own_point'->>'lat')::numeric=48.2082 and st->'own_guess'='null'::jsonb and st->'results'='[]'::jsonb,st::text;
 assert public.closer_host_state(sid)->'results'='[]'::jsonb;
 assert public.closer_host_action(sid,0,'guess','reveal')->>'ok'='true';
 st:=public.closer_host_state(sid);
 assert (st->'target'->>'lat')::numeric=48.1374,st::text;
 assert (select array_agg(r->>'name' order by ord) from jsonb_array_elements(st->'results') with ordinality x(r,ord))=array['Ben','Cleo','Ada','Dora'],st::text;
 assert (select (r->>'distance')::numeric<1 and (r->>'points')::integer=3 and r->>'lat' is not null from jsonb_array_elements(st->'results') r where r->>'name'='Ben');
 assert (select (r->>'distance')::numeric between 295 and 310 and (r->>'points')::integer=2 from jsonb_array_elements(st->'results') r where r->>'name'='Cleo');
 assert (select (r->>'distance')::numeric between 350 and 360 and (r->>'points')::integer=1 from jsonb_array_elements(st->'results') r where r->>'name'='Ada');
 assert (select (r->>'points')::integer=0 from jsonb_array_elements(st->'results') r where r->>'name'='Dora');
 assert (select score from private.closer_players where id=b)=3;
 -- The second round is a number question again.
 assert public.closer_host_action(sid,0,'reveal','next')->>'ok'='true';
 st:=public.closer_player_state(sid,a,repeat('a',64));assert st->>'kind'='number' and st->'view'='null'::jsonb;
 assert public.closer_map_guess(sid,a,repeat('a',64),1,48,11)->>'error'='INVALID_GUESS';
 assert public.closer_guess(sid,a,repeat('a',64),1,'99')->>'ok'='true';
 assert not has_function_privilege('anon','public.closer_map_question_save(bigint,text,numeric,numeric,jsonb)','execute');
 assert has_function_privilege('anon','public.closer_map_guess(uuid,uuid,text,integer,numeric,numeric)','execute');
end;$$;
select 'PASS: Näher dran map questions: starters, validation, ownership, hidden solution and distances, km scoring 3/2/1, mixed rounds' as result;
