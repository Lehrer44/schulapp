-- Quiz Studio · pin images: send the picture once per question instead of with every state poll.
-- Apply after quiz_pin.sql. Before, every poll of every student (about every 1.6 s) carried the whole
-- picture (often several MB); with a full class this overloaded network and browsers.
-- The state now carries only media_id (a fingerprint); quiz_live_pin_media returns the picture itself,
-- only for the current pin question and only to a participant of the session with a valid token.
CREATE OR REPLACE FUNCTION private.quiz_live_student_state_impl(p_session_id uuid, p_participant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.quiz_live_sessions%rowtype;
  v_question jsonb;
  v_safe_question jsonb;
  v_options jsonb;
  v_items jsonb;
  v_qstate jsonb;
  v_states jsonb;
  v_index integer;
  v_revealed boolean := false;
  v_own_answer jsonb := null;
  v_leaderboard jsonb;
  v_count integer;
begin
  select * into v_session from public.quiz_live_sessions s
  where s.id=p_session_id
    and exists(select 1 from public.quiz_live_participants p where p.id=p_participant_id and p.session_id=s.id);
  if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND'); end if;

  update public.quiz_live_participants set last_seen_at=pg_catalog.now()
    where id=p_participant_id and session_id=p_session_id and last_seen_at < pg_catalog.now()-interval '30 seconds';

  v_index := v_session.current_index;
  v_count := pg_catalog.jsonb_array_length(v_session.quiz_snapshot -> 'questions');
  v_qstate := case when v_index>=0 and v_index<v_count then coalesce(v_session.question_states -> v_index,'{}'::jsonb) else '{}'::jsonb end;

  -- Reads compute expiry without mutating the shared question state.
  -- All state-changing teacher actions and submissions lock the session row.
  if v_index>=0 and v_index<v_count
     and not coalesce((v_qstate ->> 'revealed')::boolean,false)
     and nullif(v_qstate ->> 'timer_deadline','') is not null
     and (v_qstate ->> 'timer_deadline')::timestamptz <= pg_catalog.clock_timestamp() then
    v_qstate := pg_catalog.jsonb_set(v_qstate,'{locked}','true'::jsonb,true);
  end if;

  v_revealed := coalesce((v_qstate ->> 'revealed')::boolean,false);
  v_safe_question := null;
  if v_session.status='running' and v_index>=0 and v_index<v_count then
    v_question := v_session.quiz_snapshot -> 'questions' -> v_index;
    v_safe_question := v_question - 'text' - 'description' - 'answers' - 'correct' - 'correctOrder' - 'media';
    if v_question->>'type'='pin' then
      v_safe_question:=jsonb_build_object('id',v_question->'id','type','pin','text',v_question->'text','textFormat',v_question->'textFormat','points',v_question->'points','media_id',case when v_question->'media'->>'data' is null then null else pg_catalog.md5(v_question->'media'->>'data') end,'media_name',v_question->'media'->'name','pinAspect',v_question->'pinAspect');
      if v_revealed then v_safe_question:=v_safe_question||jsonb_build_object('pinTarget',v_question->'pinTarget');end if;
    elsif v_question ->> 'type' in ('single','multiple') then
      select coalesce(pg_catalog.jsonb_agg(
        case when v_revealed then o.value else o.value - 'correct' end order by o.ordinality
      ),'[]'::jsonb) into v_options
      from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'options','[]'::jsonb))
        with ordinality o(value, ordinality);
      v_safe_question := v_safe_question || pg_catalog.jsonb_build_object('options',v_options);
    elsif v_question ->> 'type'='ranking' then
      select coalesce(pg_catalog.jsonb_agg(o.value order by pg_catalog.md5(p_participant_id::text || (o.value ->> 'id'))),'[]'::jsonb)
        into v_items
      from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'items','[]'::jsonb)) o(value);
      v_safe_question := v_safe_question || pg_catalog.jsonb_build_object('items',v_items);
      if v_revealed then
        select coalesce(pg_catalog.jsonb_agg(i.value ->> 'id' order by i.ordinality),'[]'::jsonb) into v_options
        from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'items','[]'::jsonb))
          with ordinality i(value,ordinality);
        v_safe_question := v_safe_question || pg_catalog.jsonb_build_object('correctOrder',v_options);
      end if;
    elsif v_question ->> 'type'='truefalse' and v_revealed then
      v_safe_question := v_safe_question || pg_catalog.jsonb_build_object('correct',v_question -> 'correct');
    elsif v_question ->> 'type'='shortanswer' and v_revealed then
      v_safe_question := v_safe_question || pg_catalog.jsonb_build_object('answers',coalesce(v_question -> 'answers','[]'::jsonb));
    end if;
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'name',p.name,
      'score',coalesce(sc.score,0),
      'answered',case when v_index>=0 and v_index<v_count then exists(
        select 1 from public.quiz_live_responses r where r.session_id=v_session.id
          and r.participant_id=p.id and r.question_index=v_index
      ) else false end
    ) order by coalesce(sc.score,0) desc, pg_catalog.lower(p.name)
  ),'[]'::jsonb) into v_leaderboard
  from public.quiz_live_participants p
  left join lateral (
    select coalesce(pg_catalog.sum(r.awarded_points),0) as score
    from public.quiz_live_responses r where r.session_id=v_session.id and r.participant_id=p.id
  ) sc on true
  where p.session_id=v_session.id;

  select pg_catalog.jsonb_build_object(
    'answer',r.answer,'is_correct',case when v_revealed then r.is_correct else null end,
    'awarded_points',case when v_revealed then r.awarded_points else 0 end,
    'submitted_at',r.submitted_at,'reviewed',r.evaluated_at is not null
  ) into v_own_answer
  from public.quiz_live_responses r
  where r.session_id=v_session.id and r.participant_id=p_participant_id and r.question_index=v_index;

  return pg_catalog.jsonb_build_object(
    'ok',true,'session_id',v_session.id,'title',v_session.quiz_title,'status',v_session.status,
    'current_index',v_session.current_index,'question_count',v_count,'question_state',v_qstate,
    'play_mode',coalesce(v_qstate->>'mode','classic'),'round_open',case when v_session.quiz_snapshot->>'rules_version'='1' then v_qstate->>'opened_at' is not null else true end,'elapsed_ms',case when v_own_answer is not null and v_qstate->>'opened_at' is not null then greatest(0,extract(epoch from ((v_own_answer->>'submitted_at')::timestamptz-(v_qstate->>'opened_at')::timestamptz))*1000) else null end,
    'question',v_safe_question,'own_response',v_own_answer,'leaderboard',v_leaderboard,
    'locked',coalesce((v_qstate ->> 'locked')::boolean,false),'revealed',v_revealed
  );
end;
$function$;

create or replace function public.quiz_live_pin_media(p_session_id uuid,p_participant_id uuid,p_token text,p_question_index integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_session public.quiz_live_sessions%rowtype;v_question jsonb;
begin
 if not private.participant_token_valid(p_participant_id,'quiz',p_token) then return jsonb_build_object('ok',false,'error','INVALID_PARTICIPANT_TOKEN');end if;
 select s.* into v_session from public.quiz_live_sessions s
 where s.id=p_session_id and exists(select 1 from public.quiz_live_participants p where p.id=p_participant_id and p.session_id=s.id);
 if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND');end if;
 if v_session.status<>'running' or p_question_index is null or p_question_index<>v_session.current_index then return jsonb_build_object('ok',false,'error','QUESTION_NOT_ACTIVE');end if;
 v_question:=v_session.quiz_snapshot->'questions'->p_question_index;
 if v_question->>'type' is distinct from 'pin' or v_question->'media'->>'type' is distinct from 'image' then return jsonb_build_object('ok',false,'error','NO_MEDIA');end if;
 return jsonb_build_object('ok',true,'question_index',p_question_index,'media',jsonb_build_object('type','image','name',v_question->'media'->'name','data',v_question->'media'->'data'),'media_id',pg_catalog.md5(v_question->'media'->>'data'));
end;$$;
revoke all on function public.quiz_live_pin_media(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.quiz_live_pin_media(uuid,uuid,text,integer) to anon,authenticated;
revoke all on function private.quiz_live_student_state_impl(uuid,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
