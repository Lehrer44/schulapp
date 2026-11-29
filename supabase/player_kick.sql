-- Spieler aus der Rangliste entfernen (alle Spiele im Quiz Studio). Apply after closer.sql.
-- Die Spielleitung entfernt eine Person; deren Antworten, Stimmen und Punkte werden gelöscht.
-- Dieselbe Person (derselbe Browser-Tab) kann danach mit einem anderen Namen wieder beitreten,
-- auch wenn das Spiel bereits läuft. Andere neue Personen bleiben nach Spielstart ausgeschlossen.

-- Remembers removed participation tokens (only hashes) so exactly that tab may rejoin a running game.
create table if not exists private.classroom_kicked(
 kind text not null check(kind in ('bluff','rather','same','yesno','closer')),
 session_id uuid not null,
 token_hash text not null,
 team integer,
 kicked_at timestamptz not null default clock_timestamp(),
 primary key(kind,session_id,token_hash)
);
alter table private.classroom_kicked enable row level security;
revoke all on private.classroom_kicked from public,anon,authenticated;

-- Bump revision and realtime signal of a party game room.
create or replace function private.classroom_party_touch(p_kind text,p_session uuid)
returns void language plpgsql security definer set search_path='' as $$
declare rev bigint;
begin
 if p_kind='bluff' then perform private.bluff_touch(p_session);
 elsif p_kind='yesno' then perform private.yesno_touch(p_session);
 elsif p_kind in ('rather','same','closer') then
  execute format('update private.%I set revision=revision+1 where id=$1 returning revision',p_kind||'_sessions') into rev using p_session;
  execute format('update public.%I set revision=$1 where session_id=$2',p_kind||'_live_signals') using rev,p_session;
 end if;
end;$$;
revoke all on function private.classroom_party_touch(text,uuid) from public,anon,authenticated;

create or replace function public.classroom_kick_player(p_kind text,p_session_id uuid,p_player_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_owner uuid; v_phase text; v_hash text; v_team integer; v_states jsonb; st jsonb; idx integer; next_id uuid;
begin
 if auth.uid() is null then return jsonb_build_object('ok',false,'error','NOT_AUTHENTICATED');end if;
 if p_kind is null or p_session_id is null or p_player_id is null then return jsonb_build_object('ok',false,'error','INVALID_ACTION');end if;

 if p_kind='quiz' then
  select s.owner_id,s.status,s.current_index,s.question_states into v_owner,v_phase,idx,v_states from public.quiz_live_sessions s where s.id=p_session_id for update;
  if v_owner is null or v_owner is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
  if not exists(select 1 from public.quiz_live_participants where id=p_player_id and session_id=p_session_id) then return jsonb_build_object('ok',true);end if;
  -- Buzzer/quick answer: if the removed person is being called right now, call the next entry instead.
  if v_phase='running' and idx>=0 then
   st:=v_states->idx;
   if st is not null and exists(select 1 from public.quiz_live_responses r where r.session_id=p_session_id and r.participant_id=p_player_id and r.question_index=idx and r.id::text=st->>'active_response_id') then
    select r.id into next_id from public.quiz_live_responses r where r.session_id=p_session_id and r.question_index=idx and r.evaluated_at is null and r.participant_id<>p_player_id order by r.submitted_at,r.id limit 1;
    if next_id is null then st:=st || jsonb_build_object('active_response_id',null);
    else st:=st || jsonb_build_object('active_response_id',next_id,'shown_ids',coalesce(st->'shown_ids','[]'::jsonb)||to_jsonb(next_id));end if;
    update public.quiz_live_sessions set question_states=jsonb_set(question_states,array[idx::text],st) where id=p_session_id;
   end if;
  end if;
  delete from private.participant_credentials where participant_id=p_player_id and kind='quiz';
  delete from public.quiz_live_participants where id=p_player_id and session_id=p_session_id;
  update public.quiz_live_sessions set updated_at=clock_timestamp() where id=p_session_id;
  return jsonb_build_object('ok',true);
 end if;

 if p_kind not in ('bluff','rather','same','yesno','closer') then return jsonb_build_object('ok',false,'error','INVALID_ACTION');end if;
 execute format('select owner_id,phase from private.%I where id=$1 for update',p_kind||'_sessions') into v_owner,v_phase using p_session_id;
 if v_owner is null or v_owner is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
 if p_kind='same' then
  select token_hash,team into v_hash,v_team from private.same_players where id=p_player_id and session_id=p_session_id;
 else
  execute format('select token_hash from private.%I where id=$1 and session_id=$2',p_kind||'_players') into v_hash using p_player_id,p_session_id;
 end if;
 if v_hash is null then return jsonb_build_object('ok',true);end if;
 insert into private.classroom_kicked(kind,session_id,token_hash,team) values(p_kind,p_session_id,v_hash,v_team)
 on conflict(kind,session_id,token_hash) do update set team=excluded.team,kicked_at=clock_timestamp();
 -- Entries, votes, guesses and answers of that person are removed by the foreign keys (on delete cascade).
 execute format('delete from private.%I where id=$1 and session_id=$2',p_kind||'_players') using p_player_id,p_session_id;
 -- Ja oder Nein counts the players of the running question; one fewer answer is now expected.
 if p_kind='yesno' and v_phase='question' then
  update private.yesno_sessions set player_count=greatest(player_count-1,0) where id=p_session_id;
 end if;
 perform private.classroom_party_touch(p_kind,p_session_id);
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function public.classroom_kick_player(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.classroom_kick_player(text,uuid,uuid) to authenticated;

-- Rejoin of a removed tab into a running party game. Creates the player row (score 0, previous team in
-- Dieselbe Antwort); the regular join function then finds it by token. Returns an error object or null.
create or replace function private.classroom_rejoin(p_kind text,p_code text,p_name text,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_code text:=upper(btrim(coalesce(p_code,''))); v_name text:=btrim(coalesce(p_name,'')); v_hash text; sid uuid; ph text; k private.classroom_kicked%rowtype; lim integer:=50; n integer;
begin
 if p_kind not in ('bluff','rather','same','yesno','closer') or p_token is null or p_token!~'^[a-f0-9]{64}$' or v_code!~'^[A-Z0-9]{5}$' then return null;end if;
 execute format('select id,phase from private.%I where join_code=$1 for update',p_kind||'_sessions') into sid,ph using v_code;
 if sid is null or ph in ('lobby','ended','finished') then return null;end if;
 v_hash:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 select * into k from private.classroom_kicked where kind=p_kind and session_id=sid and token_hash=v_hash;
 if not found then return null;end if;
 if length(v_name) not between 1 and 40 then return jsonb_build_object('ok',false,'error','INVALID_JOIN_INPUT');end if;
 if not private.classroom_join_allowed(p_kind) then return jsonb_build_object('ok',false,'error','JOIN_RATE_LIMITED');end if;
 execute format('select count(*) from private.%I where session_id=$1 and lower(btrim(name))=lower($2)',p_kind||'_players') into n using sid,v_name;
 if n>0 then return jsonb_build_object('ok',false,'error','NAME_TAKEN');end if;
 if p_kind='yesno' then lim:=100;end if;
 execute format('select count(*) from private.%I where session_id=$1',p_kind||'_players') into n using sid;
 if n>=lim then return jsonb_build_object('ok',false,'error','ROOM_FULL');end if;
 if p_kind='same' then
  insert into private.same_players(session_id,name,token_hash,team) values(sid,v_name,v_hash,k.team);
 else
  execute format('insert into private.%I(session_id,name,token_hash) values($1,$2,$3)',p_kind||'_players') using sid,v_name,v_hash;
 end if;
 if p_kind='yesno' and ph='question' then update private.yesno_sessions set player_count=player_count+1 where id=sid;end if;
 delete from private.classroom_kicked where kind=p_kind and session_id=sid and token_hash=v_hash;
 perform private.classroom_party_touch(p_kind,sid);
 return null;
end;$$;
revoke all on function private.classroom_rejoin(text,text,text,text) from public,anon,authenticated;
grant execute on function private.classroom_rejoin(text,text,text,text) to anon,authenticated;

-- Join entry points: try the rejoin path first, then the unchanged regular join.
create or replace function public.rather_join(p_code text,p_name text,p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v jsonb:=private.classroom_rejoin('rather',p_code,p_name,p_token);
begin if v is not null then return v;end if;return private.rather_api('join',jsonb_build_object('p_code',p_code,'p_name',p_name,'p_token',p_token));end;$$;
create or replace function public.same_join(p_code text,p_name text,p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v jsonb:=private.classroom_rejoin('same',p_code,p_name,p_token);
begin if v is not null then return v;end if;return private.same_api('join',jsonb_build_object('p_code',p_code,'p_name',p_name,'p_token',p_token));end;$$;
create or replace function public.closer_join(p_code text,p_name text,p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v jsonb:=private.classroom_rejoin('closer',p_code,p_name,p_token);
begin if v is not null then return v;end if;return private.closer_api('join',jsonb_build_object('p_code',p_code,'p_name',p_name,'p_token',p_token));end;$$;
create or replace function public.yesno_join(p_code text,p_name text,p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v jsonb:=private.classroom_rejoin('yesno',p_code,p_name,p_token);
begin if v is not null then return v;end if;return private.yesno_api_join(p_code,p_name,p_token);end;$$;

-- Manipulation keeps its own join function; only the rejoin step is added in front.
create or replace function public.bluff_join(p_code text,p_name text,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.bluff_sessions%rowtype;p private.bluff_players%rowtype;v_name text:=btrim(coalesce(p_name,''));v jsonb;begin
 v:=private.classroom_rejoin('bluff',p_code,p_name,p_token);
 if v is not null then return v;end if;
 if not private.classroom_join_allowed('bluff') then return jsonb_build_object('ok',false,'error','JOIN_RATE_LIMITED');end if;
 if upper(btrim(coalesce(p_code,''))) !~ '^[A-Z0-9]{5}$' or length(v_name) not between 1 and 40 or p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'error','INVALID_JOIN_INPUT');end if;
 select * into s from private.bluff_sessions where join_code=upper(btrim(p_code)) and phase<>'ended' for update;
 if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND');end if;
 select * into p from private.bluff_players where session_id=s.id and lower(btrim(name))=lower(v_name);
 if found then
 if not private.bluff_token_valid(s.id,p.id,p_token) then return jsonb_build_object('ok',false,'error','NAME_TAKEN');end if;
 else
 if s.phase<>'lobby' then return jsonb_build_object('ok',false,'error','GAME_ALREADY_STARTED');end if;
 if (select count(*) from private.bluff_players where session_id=s.id)>=50 then return jsonb_build_object('ok',false,'error','ROOM_FULL');end if;
 insert into private.bluff_players(session_id,name,token_hash) values(s.id,v_name,encode(sha256(convert_to(p_token,'UTF8')),'hex')) returning * into p;
 perform private.bluff_touch(s.id);
 end if;
 return jsonb_build_object('ok',true,'session_id',s.id,'player_id',p.id,'name',p.name,'join_code',s.join_code);
end;$$;

revoke all on function public.rather_join(text,text,text),public.same_join(text,text,text),public.closer_join(text,text,text),public.yesno_join(text,text,text),public.bluff_join(text,text,text) from public,anon,authenticated;
grant execute on function public.rather_join(text,text,text),public.same_join(text,text,text),public.closer_join(text,text,text),public.yesno_join(text,text,text),public.bluff_join(text,text,text) to anon,authenticated;
notify pgrst,'reload schema';
