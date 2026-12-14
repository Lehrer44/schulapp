-- Näher dran · map questions ("Wo liegt …?"). Apply after closer.sql (and player_kick.sql / quiz_presence.sql).
-- A map question stores the solution as a place (lat/lng) and an optional start view. Players tap a place;
-- the server stores the place and its distance to the solution in km. Scoring stays as before: the closest
-- guess 3 points, the second 2, the third 1 (map answers are stored with answer 0 and the distance as value).
-- Before the reveal nobody receives a distance, not even the own one, so players cannot home in on the solution.
alter table private.closer_questions add column if not exists kind text not null default 'number';
alter table private.closer_questions add column if not exists lat numeric;
alter table private.closer_questions add column if not exists lng numeric;
alter table private.closer_questions add column if not exists view jsonb;
do $$begin
 if not exists(select 1 from pg_constraint where conname='closer_questions_kind_check') then
  alter table private.closer_questions add constraint closer_questions_kind_check check(kind in ('number','map'));
 end if;
 if not exists(select 1 from pg_constraint where conname='closer_questions_place_check') then
  alter table private.closer_questions add constraint closer_questions_place_check check(kind<>'map' or (lat between -85 and 85 and lng between -180 and 180));
 end if;
end;$$;
alter table private.closer_catalogs add column if not exists maps_seeded boolean not null default false;
alter table private.closer_guesses add column if not exists lat numeric;
alter table private.closer_guesses add column if not exists lng numeric;

create or replace function private.closer_api(p_action text,a jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();s private.closer_sessions%rowtype;p private.closer_players%rowtype;
 sid uuid;pid uuid;qid bigint;qs jsonb;ids bigint[];code text;txt text;v_unit text;num numeric;n integer;changed boolean:=false;v_answer numeric;v_kind text;v_lat numeric;v_lng numeric;v_view jsonb;
begin
 if p_action not in ('join','player_state','guess','map_guess') and uid is null then return jsonb_build_object('ok',false,'error','NOT_AUTHENTICATED');end if;
 if p_action in ('question_list','question_save','map_question_save','question_delete','quiz_list','quiz_save','quiz_delete','quiz_start','create') then
  -- Seed once per account, so editing/deleting a starter never affects another teacher.
  insert into private.closer_catalogs values(uid) on conflict do nothing;
  if found then
   insert into private.closer_questions(owner_id,question,answer,unit) values
    (uid,'Wie hoch ist der Kölner Dom?',157,'m'),
    (uid,'Wie viele Knochen hat ein erwachsener Mensch?',206,'Knochen'),
    (uid,'Wie viele Mitgliedstaaten hat die Europäische Union?',27,'Staaten'),
    (uid,'In welchem Jahr fiel die Berliner Mauer?',1989,''),
    (uid,'Wie hoch ist die Zugspitze?',2962,'m'),
    (uid,'Wie viele Tasten hat ein Klavier?',88,'Tasten'),
    (uid,'Wie viele Minuten hat ein Tag?',1440,'Minuten'),
    (uid,'Wie viele Bundesländer hat Deutschland?',16,'Bundesländer'),
    (uid,'Wie schnell ist Schall in Luft bei 20 °C?',343,'m/s'),
    (uid,'Wie lang ist ein Marathon?',42.195,'km');
  end if;
  -- Map starters arrive once per account as well, also for accounts that existed before map questions.
  update private.closer_catalogs set maps_seeded=true where owner_id=uid and not maps_seeded;
  if found then
   insert into private.closer_questions(owner_id,question,answer,unit,kind,lat,lng,view) values
    (uid,'Wo liegt Berlin?',0,'km','map',52.52,13.405,'{"lat":51,"lng":10,"zoom":5}'),
    (uid,'Wo liegt Paris?',0,'km','map',48.8566,2.3522,'{"lat":50,"lng":10,"zoom":4}'),
    (uid,'Wo liegt Rom?',0,'km','map',41.9028,12.4964,'{"lat":50,"lng":10,"zoom":4}'),
    (uid,'Wo liegt Madrid?',0,'km','map',40.4168,-3.7038,'{"lat":50,"lng":10,"zoom":4}'),
    (uid,'Wo liegt Hamburg?',0,'km','map',53.5511,9.9937,'{"lat":51,"lng":10,"zoom":5}'),
    (uid,'Wo liegt der Bodensee?',0,'km','map',47.63,9.37,'{"lat":51,"lng":10,"zoom":5}'),
    (uid,'Wo liegt Kairo?',0,'km','map',30.0444,31.2357,null),
    (uid,'Wo liegt New York?',0,'km','map',40.7128,-74.006,null),
    (uid,'Wo liegt Sydney?',0,'km','map',-33.8688,151.2093,null),
    (uid,'Wo liegt der Mount Everest?',0,'km','map',27.9881,86.925,null);
  end if;
 end if;
 if p_action='question_list' then
  return jsonb_build_object('ok',true,'questions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'question',question,'answer',answer,'unit',unit,'kind',kind,'lat',lat,'lng',lng,'view',view) order by id),'[]') from private.closer_questions where owner_id=uid));
 elsif p_action='question_save' then
  txt:=btrim(a->>'p_question');qid:=(a->>'p_id')::bigint;v_unit:=btrim(coalesce(a->>'p_unit',''));
  if txt is null or length(txt) not between 5 and 300 then return jsonb_build_object('ok',false,'error','INVALID_QUESTION');end if;
  if a->>'p_answer' is null or (a->>'p_answer')!~'^-?[0-9]+(\.[0-9]+)?$' then return jsonb_build_object('ok',false,'error','INVALID_ANSWER');end if;
  num:=(a->>'p_answer')::numeric;
  if abs(num)>1000000000000 then return jsonb_build_object('ok',false,'error','INVALID_ANSWER');end if;
  if length(v_unit)>20 then return jsonb_build_object('ok',false,'error','INVALID_UNIT');end if;
  if qid is null then insert into private.closer_questions(owner_id,question,answer,unit) values(uid,txt,num,v_unit) returning id into qid;
  else update private.closer_questions set question=txt,answer=num,unit=v_unit,kind='number',lat=null,lng=null,view=null where id=qid and owner_id=uid;
   if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
  end if;
  return jsonb_build_object('ok',true,'id',qid);
 elsif p_action='map_question_save' then
  -- Map question: the solution is a place; the start view (centre and zoom) is optional.
  txt:=btrim(a->>'p_question');qid:=(a->>'p_id')::bigint;
  if txt is null or length(txt) not between 5 and 300 then return jsonb_build_object('ok',false,'error','INVALID_QUESTION');end if;
  if jsonb_typeof(a->'p_lat') is distinct from 'number' or jsonb_typeof(a->'p_lng') is distinct from 'number' then return jsonb_build_object('ok',false,'error','INVALID_PLACE');end if;
  v_lat:=(a->>'p_lat')::numeric;v_lng:=(a->>'p_lng')::numeric;
  if v_lat not between -85 and 85 or v_lng not between -180 and 180 then return jsonb_build_object('ok',false,'error','INVALID_PLACE');end if;
  v_view:=nullif(a->'p_view','null'::jsonb);
  if v_view is not null then
   if jsonb_typeof(v_view->'lat') is distinct from 'number' or jsonb_typeof(v_view->'lng') is distinct from 'number' or jsonb_typeof(v_view->'zoom') is distinct from 'number'
    or (v_view->>'lat')::numeric not between -85 and 85 or (v_view->>'lng')::numeric not between -180 and 180 or (v_view->>'zoom')::numeric not between 1 and 12 then
    return jsonb_build_object('ok',false,'error','INVALID_VIEW');end if;
   v_view:=jsonb_build_object('lat',round((v_view->>'lat')::numeric,4),'lng',round((v_view->>'lng')::numeric,4),'zoom',round((v_view->>'zoom')::numeric,1));
  end if;
  v_lat:=round(v_lat,5);v_lng:=round(v_lng,5);
  if qid is null then insert into private.closer_questions(owner_id,question,answer,unit,kind,lat,lng,view) values(uid,txt,0,'km','map',v_lat,v_lng,v_view) returning id into qid;
  else update private.closer_questions set question=txt,answer=0,unit='km',kind='map',lat=v_lat,lng=v_lng,view=v_view where id=qid and owner_id=uid;
   if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
  end if;
  return jsonb_build_object('ok',true,'id',qid);
 elsif p_action='question_delete' then
  delete from private.closer_questions where id=(a->>'p_id')::bigint and owner_id=uid;
  if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
 elsif p_action='quiz_list' then
  return jsonb_build_object('ok',true,'quizzes',(select coalesce(jsonb_agg(to_jsonb(q) order by q.name),'[]') from (select id,name,questions from private.closer_quizzes where owner_id=uid) q));
 elsif p_action='quiz_delete' then
  delete from private.closer_quizzes where id=(a->>'p_id')::uuid and owner_id=uid;
  if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
 elsif p_action in ('quiz_save','create','quiz_start') then
  if p_action='quiz_start' then
   select questions into qs from private.closer_quizzes where id=(a->>'p_id')::uuid and owner_id=uid;
   if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
  else
   select array_agg(x::bigint) into ids from jsonb_array_elements_text(nullif(a->'p_question_ids','null')) x;
   n:=case when p_action='quiz_save' then cardinality(ids) else (a->>'p_round_count')::integer end;
   if n is null or n not between 1 and 50 then return jsonb_build_object('ok',false,'error','INVALID_ROUND_COUNT');end if;
   if ids is not null then
    -- Saved games keep copies, so removed bank questions stay selectable when editing that game.
    if cardinality(ids)<>n or (select count(distinct x) from unnest(ids) x)<>n or exists(select 1 from unnest(ids) x where not exists(select 1 from private.closer_questions where id=x and owner_id=uid) and not (p_action='quiz_save' and exists(select 1 from private.closer_quizzes q cross join lateral jsonb_array_elements(q.questions) v where q.id=(a->>'p_id')::uuid and q.owner_id=uid and (v->>'id')::bigint=x))) then
     return jsonb_build_object('ok',false,'error','INVALID_SELECTION');end if;
    select jsonb_agg(coalesce((select jsonb_build_object('id',id,'question',question,'answer',answer,'unit',unit,'kind',kind,'lat',lat,'lng',lng,'view',view) from private.closer_questions where id=x and owner_id=uid),(select v from private.closer_quizzes q cross join lateral jsonb_array_elements(q.questions) v where q.id=(a->>'p_id')::uuid and q.owner_id=uid and (v->>'id')::bigint=x)) order by ord) into qs from unnest(ids) with ordinality t(x,ord);
   else
    select jsonb_agg(jsonb_build_object('id',id,'question',question,'answer',answer,'unit',unit,'kind',kind,'lat',lat,'lng',lng,'view',view)) into qs from (select * from private.closer_questions where owner_id=uid order by random() limit n) q;
    if coalesce(jsonb_array_length(qs),0)<>n then return jsonb_build_object('ok',false,'error','NOT_ENOUGH_QUESTIONS');end if;
   end if;
  end if;
  if p_action='quiz_save' then
   txt:=btrim(a->>'p_name');sid:=(a->>'p_id')::uuid;
   if txt is null or length(txt) not between 1 and 120 then return jsonb_build_object('ok',false,'error','INVALID_NAME');end if;
   if sid is null then insert into private.closer_quizzes(owner_id,name,questions) values(uid,txt,qs);
   else update private.closer_quizzes set name=txt,questions=qs where id=sid and owner_id=uid;
    if not found then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
   end if;
  else
   loop
    code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,5));
    exit when not exists(select 1 from private.closer_sessions where join_code=code);
   end loop;
   insert into private.closer_sessions(owner_id,join_code,questions) values(uid,code,qs) returning id into sid;
   insert into public.closer_live_signals values(sid,1);
   return jsonb_build_object('ok',true,'session_id',sid,'join_code',code);
  end if;
 elsif p_action in ('join','host_state','player_state','host_action','guess','map_guess') then
  if p_action='join' then
   if not private.classroom_join_allowed('closer') then return jsonb_build_object('ok',false,'error','JOIN_RATE_LIMITED');end if;
   select * into s from private.closer_sessions where join_code=upper(btrim(a->>'p_code')) for update;
  else select * into s from private.closer_sessions where id=(a->>'p_session_id')::uuid for update;end if;
  if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND');end if;
  if p_action in ('host_state','host_action') then
   if s.owner_id is distinct from uid then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
  else
   if coalesce(a->>'p_token','') !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
   if p_action='join' then
    select * into p from private.closer_players where session_id=s.id and token_hash=encode(sha256(convert_to(a->>'p_token','UTF8')),'hex');
    if not found then
     if s.phase<>'lobby' then return jsonb_build_object('ok',false,'error','GAME_ALREADY_STARTED');end if;
     txt:=btrim(a->>'p_name');
     if txt is null or length(txt) not between 1 and 40 then return jsonb_build_object('ok',false,'error','INVALID_JOIN_INPUT');end if;
     if (select count(*) from private.closer_players where session_id=s.id)>=50 then return jsonb_build_object('ok',false,'error','ROOM_FULL');end if;
     if exists(select 1 from private.closer_players where session_id=s.id and lower(btrim(name))=lower(txt)) then return jsonb_build_object('ok',false,'error','NAME_TAKEN');end if;
     insert into private.closer_players(session_id,name,token_hash) values(s.id,txt,encode(sha256(convert_to(a->>'p_token','UTF8')),'hex')) returning * into p;
     changed:=true;
    end if;
   else
    select * into p from private.closer_players where id=(a->>'p_player_id')::uuid and session_id=s.id and token_hash=encode(sha256(convert_to(a->>'p_token','UTF8')),'hex');
    if not found then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
   end if;
   pid:=p.id;
  end if;
  v_kind:=coalesce(s.questions->s.round_index->>'kind','number');
  if p_action='map_guess' then
   -- A tap on the map: the server stores the place and its distance to the solution in km (haversine).
   if s.phase<>'guess' or (a->>'p_round')::integer is distinct from s.round_index then return jsonb_build_object('ok',false,'error','PHASE_CHANGED');end if;
   if v_kind<>'map' then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   if jsonb_typeof(a->'p_lat') is distinct from 'number' or jsonb_typeof(a->'p_lng') is distinct from 'number' then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   v_lat:=round((a->>'p_lat')::numeric,5);v_lng:=round((a->>'p_lng')::numeric,5);
   if v_lat not between -85 and 85 or v_lng not between -180 and 180 then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   num:=round((2*6371*asin(least(1,sqrt(power(sin(radians(v_lat-(s.questions->s.round_index->>'lat')::numeric)/2),2)+cos(radians((s.questions->s.round_index->>'lat')::numeric))*cos(radians(v_lat))*power(sin(radians(v_lng-(s.questions->s.round_index->>'lng')::numeric)/2),2)))))::numeric,1);
   insert into private.closer_guesses(session_id,round_index,player_id,value,lat,lng) values(s.id,s.round_index,pid,num,v_lat,v_lng)
    on conflict(session_id,round_index,player_id) do update set value=excluded.value,lat=excluded.lat,lng=excluded.lng;
   changed:=true;
  elsif p_action='guess' then
   if s.phase<>'guess' or (a->>'p_round')::integer is distinct from s.round_index then return jsonb_build_object('ok',false,'error','PHASE_CHANGED');end if;
   if v_kind='map' then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   if a->>'p_value' is null or (a->>'p_value')!~'^-?[0-9]+(\.[0-9]+)?$' then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   num:=(a->>'p_value')::numeric;
   if abs(num)>1000000000000 then return jsonb_build_object('ok',false,'error','INVALID_GUESS');end if;
   -- A guess can be corrected until the host reveals the answer.
   insert into private.closer_guesses(session_id,round_index,player_id,value) values(s.id,s.round_index,pid,num)
    on conflict(session_id,round_index,player_id) do update set value=excluded.value where private.closer_guesses.value is distinct from excluded.value;
   changed:=true;
  elsif p_action='host_action' then
   txt:=a->>'p_action';
   if txt='end' then
    if s.phase<>'ended' then update private.closer_sessions set phase='ended' where id=s.id;changed:=true;end if;
   else
    if (a->>'p_round')::integer is distinct from s.round_index or a->>'p_phase' is distinct from s.phase then return jsonb_build_object('ok',false,'error','PHASE_CHANGED');end if;
    if txt='start' and s.phase='lobby' then
     if (select count(*) from private.closer_players where session_id=s.id)<2 then return jsonb_build_object('ok',false,'error','NEED_TWO_PLAYERS');end if;
     update private.closer_sessions set phase='guess' where id=s.id;
    elsif txt='reveal' and s.phase='guess' then
     if not exists(select 1 from private.closer_guesses where session_id=s.id and round_index=s.round_index) then return jsonb_build_object('ok',false,'error','NO_GUESSES');end if;
     -- Closest guess 3 points, second 2, third 1. Equal distances share a place and its points.
     v_answer:=(s.questions->s.round_index->>'answer')::numeric;
     update private.closer_guesses g set points=case r.place when 1 then 3 when 2 then 2 when 3 then 1 else 0 end
      from (select player_id,1+(select count(*) from private.closer_guesses o where o.session_id=s.id and o.round_index=s.round_index and abs(o.value-v_answer)<abs(x.value-v_answer)) place
            from private.closer_guesses x where x.session_id=s.id and x.round_index=s.round_index) r
      where g.session_id=s.id and g.round_index=s.round_index and g.player_id=r.player_id;
     update private.closer_players pl set score=pl.score+g.points from private.closer_guesses g
      where g.session_id=s.id and g.round_index=s.round_index and g.player_id=pl.id and pl.session_id=s.id;
     update private.closer_sessions set phase='reveal' where id=s.id;
    elsif txt='scores' and s.phase='reveal' then update private.closer_sessions set phase='leaderboard' where id=s.id;
    elsif txt='next' and s.phase in ('reveal','leaderboard') then
     update private.closer_sessions set phase=case when round_index+1=jsonb_array_length(questions) then 'ended' else 'guess' end,
      round_index=least(round_index+1,jsonb_array_length(questions)-1) where id=s.id;
    else return jsonb_build_object('ok',false,'error','INVALID_ACTION');end if;
    changed:=true;
   end if;
  end if;
  if changed then
   update private.closer_sessions set revision=revision+1 where id=s.id returning * into s;
   update public.closer_live_signals set revision=s.revision where session_id=s.id;
  end if;
  if p_action='join' then return jsonb_build_object('ok',true,'session_id',s.id,'player_id',pid,'name',p.name,'join_code',s.join_code);end if;
  if p_action in ('host_state','player_state') then
   v_answer:=case when s.phase in ('reveal','leaderboard') then (s.questions->s.round_index->>'answer')::numeric end;
   return jsonb_build_object('ok',true,'session_id',s.id,'join_code',s.join_code,'revision',s.revision,'phase',s.phase,'round_index',s.round_index,'round_count',jsonb_array_length(s.questions),
    'question',case when s.phase not in ('lobby','ended') then s.questions->s.round_index->>'question' end,
    'unit',case when s.phase not in ('lobby','ended') then coalesce(s.questions->s.round_index->>'unit','') end,
    'kind',case when s.phase not in ('lobby','ended') then v_kind end,
    'view',case when s.phase not in ('lobby','ended') and v_kind='map' then s.questions->s.round_index->'view' end,
    'answer',v_answer,
    -- For a map the own distance stays hidden until the reveal; the player gets the own pin back instead.
    'own_guess',case when v_kind='map' then null else (select value from private.closer_guesses where session_id=s.id and round_index=s.round_index and player_id=pid) end,
    'own_point',case when v_kind='map' then (select jsonb_build_object('lat',lat,'lng',lng) from private.closer_guesses where session_id=s.id and round_index=s.round_index and player_id=pid) end,
    'target',case when v_answer is not null and v_kind='map' then jsonb_build_object('lat',(s.questions->s.round_index->>'lat')::numeric,'lng',(s.questions->s.round_index->>'lng')::numeric) end,
    'players',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'score',score,'guessed',exists(select 1 from private.closer_guesses where session_id=s.id and round_index=s.round_index and player_id=pl.id)) order by score desc,joined_at,id),'[]') from private.closer_players pl where session_id=s.id),
    -- Guesses stay hidden from everybody until the reveal.
    'results',case when v_answer is not null then (select coalesce(jsonb_agg(jsonb_build_object('id',pl.id,'name',pl.name,'value',g.value,'distance',abs(g.value-v_answer),'points',coalesce(g.points,0),'lat',g.lat,'lng',g.lng) order by abs(g.value-v_answer),pl.joined_at,pl.id),'[]') from private.closer_guesses g join private.closer_players pl on pl.id=g.player_id where g.session_id=s.id and g.round_index=s.round_index) else '[]'::jsonb end);
  end if;
 else return jsonb_build_object('ok',false,'error','INVALID_ACTION');
 end if;
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function private.closer_api(text,jsonb) from public,anon,authenticated;
grant execute on function private.closer_api(text,jsonb) to anon,authenticated;

create or replace function public.closer_map_question_save(p_id bigint,p_question text,p_lat numeric,p_lng numeric,p_view jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.closer_api('map_question_save',jsonb_build_object('p_id',p_id,'p_question',p_question,'p_lat',p_lat,'p_lng',p_lng,'p_view',p_view));$$;
revoke all on function public.closer_map_question_save(bigint,text,numeric,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.closer_map_question_save(bigint,text,numeric,numeric,jsonb) to authenticated;

create or replace function public.closer_map_guess(p_session_id uuid,p_player_id uuid,p_token text,p_round integer,p_lat numeric,p_lng numeric) returns jsonb language sql security invoker set search_path='' as $$select private.closer_api('map_guess',jsonb_build_object('p_session_id',p_session_id,'p_player_id',p_player_id,'p_token',p_token,'p_round',p_round,'p_lat',p_lat,'p_lng',p_lng));$$;
revoke all on function public.closer_map_guess(uuid,uuid,text,integer,numeric,numeric) from public,anon,authenticated;
grant execute on function public.closer_map_guess(uuid,uuid,text,integer,numeric,numeric) to anon,authenticated;
notify pgrst,'reload schema';
