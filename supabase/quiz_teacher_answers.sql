-- Quiz Studio: the teacher sees classic answers as they arrive (who chose what), not only after the reveal.
-- Apply after quiz_play_modes.sql (and quiz_pin.sql). Only the session owner receives them; students and the
-- projector view never show them before the reveal. Buzzer and quick answer keep their staged disclosure.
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
 select coalesce(jsonb_agg(jsonb_build_object('participant',jsonb_build_object('id',p.id,'name',p.name),'score',p.score,'answered',p.answered) order by p.score desc,lower(p.name),p.id),'[]') into v_rank
 from (select p.id,p.name,coalesce(sum(r.awarded_points),0) as score,coalesce(bool_or(r.question_index=v_index),false) as answered
 from public.quiz_live_participants p left join public.quiz_live_responses r on r.participant_id=p.id and r.session_id=p.session_id
 where p.session_id=p_session_id group by p.id,p.name) p;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'participant_id',r.participant_id,'question_index',r.question_index,'submitted_at',r.submitted_at,'is_correct',case when v_reveal or r.evaluated_at is not null then r.is_correct else null end,'awarded_points',case when v_reveal or r.evaluated_at is not null then r.awarded_points else 0 end,'answer',case when coalesce(v_session->'question_states'->v_index->>'mode','classic')='classic' or coalesce(v_session->'question_states'->v_index->'shown_ids','[]'::jsonb) ? r.id::text then r.answer else null end,'reviewed',r.evaluated_at is not null) order by r.submitted_at,r.id),'[]') into v_rows
 from public.quiz_live_responses r where r.session_id=p_session_id and r.question_index=v_index;
 return jsonb_build_object('ok',true,'session',v_session,'leaderboard',v_rank,'responses',v_rows);
end; $function$;
revoke all on function public.quiz_live_teacher_state(uuid) from public,anon,authenticated;
grant execute on function public.quiz_live_teacher_state(uuid) to authenticated;
notify pgrst,'reload schema';
