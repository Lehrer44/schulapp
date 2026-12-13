-- Quiz Studio · show who has left the game page right now (other app or tab, home screen, locked screen).
-- Apply after quiz_teacher_answers.sql and player_kick.sql. The player page reports when it becomes hidden or
-- visible again; only the session owner receives the flag (teacher ranking and projector), never other students.
-- Classic quiz: column away_at plus 'away' in quiz_live_teacher_state.
-- Party games (Manipulation, Wer würde eher, Dieselbe Antwort, Ja oder Nein, Näher dran): table
-- private.classroom_presence, classroom_presence (player) and classroom_presence_list (host).
do $$begin
 if to_regclass('public.quiz_live_participants') is not null then
  alter table public.quiz_live_participants add column if not exists away_at timestamptz;
 end if;
end;$$;

create or replace function public.quiz_live_presence(p_session_id uuid,p_participant_id uuid,p_token text,p_away boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.participant_token_valid(p_participant_id,'quiz',p_token) then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
 if p_away is null then return jsonb_build_object('ok',false,'error','INVALID_INPUT');end if;
 update public.quiz_live_participants set away_at=case when p_away then coalesce(away_at,clock_timestamp()) else null end
 where id=p_participant_id and session_id=p_session_id
 and exists(select 1 from public.quiz_live_sessions s where s.id=p_session_id and s.status in ('lobby','running'));
 if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND');end if;
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function public.quiz_live_presence(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.quiz_live_presence(uuid,uuid,text,boolean) to anon,authenticated;

-- Teacher state as in quiz_teacher_answers.sql, with 'away' per ranking row.
CREATE OR REPLACE FUNCTION public.quiz_live_teacher_state(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid; v_session jsonb; v_rank jsonb; v_rows jsonb; v_index integer; v_reveal boolean;
begin
 select owner_id into v_owner from public.quiz_live_sessions where id=p_session_id;
 if v_owner is null or v_owner is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','NOT_OWNER'); end if;
 select jsonb_build_object('id',id,'quiz_title',quiz_title,'status',status,'current_index',current_index,'question_states',question_states,'updated_at',updated_at),current_index,coalesce((question_states->current_index->>'revealed')::boolean,false)
 into v_session,v_index,v_reveal from public.quiz_live_sessions where id=p_session_id;
 if nullif(v_session->'question_states'->v_index->>'timer_deadline','') is not null and not v_reveal and (v_session->'question_states'->v_index->>'timer_deadline')::timestamptz<=clock_timestamp() then v_session:=jsonb_set(v_session,array['question_states',v_index::text,'locked'],'true',true); end if;
 select coalesce(jsonb_agg(jsonb_build_object('participant',jsonb_build_object('id',p.id,'name',p.name),'score',p.score,'answered',p.answered,'away',p.away) order by p.score desc,lower(p.name),p.id),'[]') into v_rank
 from (select p.id,p.name,p.away_at is not null as away,coalesce(sum(r.awarded_points),0) as score,coalesce(bool_or(r.question_index=v_index),false) as answered
 from public.quiz_live_participants p left join public.quiz_live_responses r on r.participant_id=p.id and r.session_id=p.session_id
 where p.session_id=p_session_id group by p.id,p.name,p.away_at) p;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'participant_id',r.participant_id,'question_index',r.question_index,'submitted_at',r.submitted_at,'is_correct',case when v_reveal or r.evaluated_at is not null then r.is_correct else null end,'awarded_points',case when v_reveal or r.evaluated_at is not null then r.awarded_points else 0 end,'answer',case when coalesce(v_session->'question_states'->v_index->>'mode','classic')='classic' or coalesce(v_session->'question_states'->v_index->'shown_ids','[]'::jsonb) ? r.id::text then r.answer else null end,'reviewed',r.evaluated_at is not null) order by r.submitted_at,r.id),'[]') into v_rows
 from public.quiz_live_responses r where r.session_id=p_session_id and r.question_index=v_index;
 return jsonb_build_object('ok',true,'session',v_session,'leaderboard',v_rank,'responses',v_rows);
end; $function$;
revoke all on function public.quiz_live_teacher_state(uuid) from public,anon,authenticated;
grant execute on function public.quiz_live_teacher_state(uuid) to authenticated;

-- Party games: one row per player who is away right now.
create table if not exists private.classroom_presence(
 kind text not null check(kind in ('bluff','rather','same','yesno','closer')),
 session_id uuid not null,
 player_id uuid not null,
 away_since timestamptz not null default clock_timestamp(),
 primary key(kind,player_id)
);
alter table private.classroom_presence enable row level security;
revoke all on private.classroom_presence from public,anon,authenticated;

create or replace function public.classroom_presence(p_kind text,p_session_id uuid,p_player_id uuid,p_token text,p_away boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_ok boolean;
begin
 if p_kind is null or p_kind not in ('bluff','rather','same','yesno','closer') or p_away is null then return jsonb_build_object('ok',false,'error','INVALID_INPUT');end if;
 if p_token is null or p_token!~'^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
 execute format('select exists(select 1 from private.%I where id=$1 and session_id=$2 and token_hash=encode(sha256(convert_to($3,''UTF8'')),''hex''))',p_kind||'_players') into v_ok using p_player_id,p_session_id,p_token;
 if not v_ok then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
 if p_away then
  insert into private.classroom_presence(kind,session_id,player_id) values(p_kind,p_session_id,p_player_id) on conflict(kind,player_id) do nothing;
 else
  delete from private.classroom_presence where kind=p_kind and player_id=p_player_id;
 end if;
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function public.classroom_presence(text,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.classroom_presence(text,uuid,uuid,text,boolean) to anon,authenticated;

create or replace function public.classroom_presence_list(p_kind text,p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid;v_away jsonb;
begin
 if p_kind is null or p_kind not in ('bluff','rather','same','yesno','closer') then return jsonb_build_object('ok',false,'error','INVALID_INPUT');end if;
 execute format('select owner_id from private.%I where id=$1',p_kind||'_sessions') into v_owner using p_session_id;
 if v_owner is null or v_owner is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','NOT_OWNER');end if;
 execute format('select coalesce(jsonb_agg(c.player_id order by c.away_since),''[]'') from private.classroom_presence c join private.%I p on p.id=c.player_id and p.session_id=c.session_id where c.kind=$1 and c.session_id=$2',p_kind||'_players') into v_away using p_kind,p_session_id;
 return jsonb_build_object('ok',true,'away',v_away);
end;$$;
revoke all on function public.classroom_presence_list(text,uuid) from public,anon,authenticated;
grant execute on function public.classroom_presence_list(text,uuid) to authenticated;
notify pgrst,'reload schema';
