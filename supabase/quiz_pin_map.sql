-- Quiz · Pin questions on a map. Apply after quiz_presence.sql (and the other quiz scripts).
-- A pin question now has a source: a picture (as before: centre and radius on the image) or a map (pinSource 'map').
-- Map pins store mapTarget {lat,lng,view?,area?}; area is null (a single place: the closest tip(s) are correct,
-- decided at the reveal), {type:'radius',km} (tips within the circle are correct) or {type:'country',id,name,rings}
-- (tips inside the country are correct). Answers are {lat,lng}. Place and area stay on the server until the reveal.

-- Distance in km from a tap to a country outline (rings of [lng,lat,…]); 0 inside. Same as in Näher dran.
create or replace function private.quiz_geo_area_distance(p_rings jsonb,p_lat float8,p_lng float8)
returns numeric language plpgsql immutable set search_path='' as $f$
declare ring jsonb;c float8[];n integer;i integer;j integer;k integer;shifts float8[]:=array[0,360,-360];odd boolean[]:=array[false,false,false];
 kx float8:=111.32*cos(radians(p_lat));ky float8:=110.574;xi float8;yi float8;xj float8;yj float8;
 ax float8;ay float8;bx float8;by_ float8;t float8;d float8;best float8:='infinity';blat float8;blng float8;
begin
 for ring in select r from jsonb_array_elements(p_rings) r loop
  c:=array(select x::float8 from jsonb_array_elements_text(ring) with ordinality e(x,o) order by o);
  n:=array_length(c,1)/2;j:=n;
  for i in 1..n loop
   xi:=c[2*i-1];yi:=c[2*i];xj:=c[2*j-1];yj:=c[2*j];
   if (yi>p_lat)<>(yj>p_lat) then
    for k in 1..3 loop
     if p_lng+shifts[k]<(xj-xi)*(p_lat-yi)/(yj-yi)+xi then odd[k]:=not odd[k];end if;
    end loop;
   end if;
   -- Segment relative to the tap, longitudes taken the short way round.
   ax:=(xj-p_lng);ax:=(ax-360*round(ax/360))*kx;ay:=(yj-p_lat)*ky;
   bx:=(xi-p_lng);bx:=(bx-360*round(bx/360))*kx;by_:=(yi-p_lat)*ky;
   d:=(bx-ax)^2+(by_-ay)^2;
   t:=case when d=0 then 0 else greatest(0,least(1,-(ax*(bx-ax)+ay*(by_-ay))/d)) end;
   d:=(ax+t*(bx-ax))^2+(ay+t*(by_-ay))^2;
   if d<best then best:=d;blat:=yj+t*(yi-yj);blng:=xj+t*(xi-xj);end if;
   j:=i;
  end loop;
 end loop;
 if odd[1] or odd[2] or odd[3] then return 0;end if;
 if blat is null then return null;end if;
 return round((2*6371*asin(least(1,sqrt(power(sin(radians(blat-p_lat)/2),2)+cos(radians(p_lat))*cos(radians(blat))*power(sin(radians(blng-p_lng)/2),2)))))::numeric,1);
end;$f$;
revoke all on function private.quiz_geo_area_distance(jsonb,float8,float8) from public,anon,authenticated;

create or replace function private.quiz_pin_map_answer(p_value jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p_value)='object' and jsonb_typeof(p_value->'lat')='number' and jsonb_typeof(p_value->'lng')='number',false)
 and case when jsonb_typeof(p_value->'lat')='number' and jsonb_typeof(p_value->'lng')='number'
 then (p_value->>'lat')::numeric between -85 and 85 and (p_value->>'lng')::numeric between -180 and 180 else false end;
$$;

create or replace function private.quiz_pin_map_valid(p_question jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare t jsonb:=p_question->'mapTarget';v jsonb;ar jsonb;
begin
 if not private.quiz_pin_map_answer(t) then return false;end if;
 v:=nullif(t->'view','null'::jsonb);
 if v is not null and not (private.quiz_pin_map_answer(v) and jsonb_typeof(v->'zoom')='number' and (v->>'zoom')::numeric between 1 and 12) then return false;end if;
 ar:=nullif(t->'area','null'::jsonb);
 if ar is null then return true;end if;
 if ar->>'type'='radius' then return jsonb_typeof(ar->'km')='number' and (ar->>'km')::numeric between 1 and 5000;end if;
 if ar->>'type'<>'country' or length(coalesce(ar->>'id','')) not between 1 and 40 or length(coalesce(ar->>'name','')) not between 1 and 80
  or jsonb_typeof(ar->'rings') is distinct from 'array' or jsonb_array_length(ar->'rings') not between 1 and 2000 then return false;end if;
 return not exists(select 1 from jsonb_array_elements(ar->'rings') r where jsonb_typeof(r)<>'array' or jsonb_array_length(r)<6 or jsonb_array_length(r)%2<>0)
  and (select sum(jsonb_array_length(r)) from jsonb_array_elements(ar->'rings') r)<=60000
  and not exists(select 1 from jsonb_array_elements(ar->'rings') r cross join lateral jsonb_array_elements(r) x where jsonb_typeof(x)<>'number' or abs((x#>>'{}')::numeric)>540);
end;$$;

-- Distance in km from a tap to the solution: country border (0 inside), circle (0 inside) or the place.
create or replace function private.quiz_pin_map_distance(p_question jsonb,p_answer jsonb)
returns numeric language plpgsql immutable set search_path='' as $$
declare t jsonb:=p_question->'mapTarget';la float8;ln float8;d numeric;
begin
 if not private.quiz_pin_map_answer(p_answer) or not private.quiz_pin_map_answer(t) then return null;end if;
 la:=(p_answer->>'lat')::float8;ln:=(p_answer->>'lng')::float8;
 if t->'area'->>'type'='country' then return private.quiz_geo_area_distance(t->'area'->'rings',la,ln);end if;
 d:=round((2*6371*asin(least(1,sqrt(power(sin(radians(la-(t->>'lat')::float8)/2),2)+cos(radians((t->>'lat')::float8))*cos(radians(la))*power(sin(radians(ln-(t->>'lng')::float8)/2),2)))))::numeric,1);
 if t->'area'->>'type'='radius' then return greatest(0,d-(t->'area'->>'km')::numeric);end if;
 return d;
end;$$;
revoke all on function private.quiz_pin_map_answer(jsonb),private.quiz_pin_map_valid(jsonb),private.quiz_pin_map_distance(jsonb,jsonb) from public,anon,authenticated;

create or replace function private.quiz_pin_valid(p_question jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if p_question->>'pinSource'='map' then return private.quiz_pin_map_valid(p_question);end if;
 if not private.quiz_pin_point(p_question->'pinTarget')
 or jsonb_typeof(p_question->'pinTarget'->'radius') is distinct from 'number'
 or jsonb_typeof(p_question->'pinAspect') is distinct from 'number'
 or p_question->'media'->>'type' is distinct from 'image'
 or coalesce(p_question->'media'->>'data','') !~* '^data:image/(png|jpeg|webp|gif|avif|bmp);base64,[a-z0-9+/=[:space:]]+$' then return false;end if;
 return (p_question->'pinTarget'->>'radius')::numeric between 0.5 and 50
 and (p_question->>'pinAspect')::numeric between 0.01 and 100;
end;$$;
revoke all on function private.quiz_pin_valid(jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.quiz_live_is_correct(p_question jsonb, p_answer jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_type text := p_question ->> 'type';
  v_text text;
  v_expected text[];
  v_actual text[];
begin
  if p_answer is null then return false; end if;

  if v_type='pin' and p_question->>'pinSource'='map' then
    -- Map pins: radius and country count hits (distance 0); a single place is judged at the reveal (closest tips).
    if not private.quiz_pin_valid(p_question) or not private.quiz_pin_map_answer(p_answer) or p_question->'mapTarget'->'area'->>'type' is null then return false;end if;
    return private.quiz_pin_map_distance(p_question,p_answer)=0;
  elsif v_type='pin' then
    if not private.quiz_pin_valid(p_question) or not private.quiz_pin_point(p_answer) then return false;end if;
    return power((p_answer->>'x')::numeric-(p_question->'pinTarget'->>'x')::numeric,2)
      + power(((p_answer->>'y')::numeric-(p_question->'pinTarget'->>'y')::numeric)/(p_question->>'pinAspect')::numeric,2)
      <= power((p_question->'pinTarget'->>'radius')::numeric+0.000000001,2);
  elsif v_type = 'single' then
    if pg_catalog.jsonb_typeof(p_answer) <> 'string' then return false; end if;
    return exists(
      select 1
      from pg_catalog.jsonb_array_elements(coalesce(p_question -> 'options','[]'::jsonb)) o(value)
      where o.value ->> 'id' = p_answer #>> '{}'
        and coalesce((o.value ->> 'correct')::boolean,false)
    );
  elsif v_type = 'multiple' then
    if pg_catalog.jsonb_typeof(p_answer) <> 'array' then return false; end if;
    select coalesce(pg_catalog.array_agg(o.value ->> 'id' order by o.value ->> 'id'), array[]::text[])
      into v_expected
    from pg_catalog.jsonb_array_elements(coalesce(p_question -> 'options','[]'::jsonb)) o(value)
    where coalesce((o.value ->> 'correct')::boolean,false);
    select coalesce(pg_catalog.array_agg(x.value order by x.value), array[]::text[])
      into v_actual
    from pg_catalog.jsonb_array_elements_text(p_answer) x(value);
    return coalesce(pg_catalog.cardinality(v_expected),0) > 0 and v_expected = v_actual;
  elsif v_type = 'truefalse' then
    return pg_catalog.jsonb_typeof(p_answer) = 'boolean'
      and p_answer = coalesce(p_question -> 'correct','null'::jsonb);
  elsif v_type = 'ranking' then
    if pg_catalog.jsonb_typeof(p_answer) <> 'array' then return false; end if;
    select coalesce(pg_catalog.array_agg(i.value ->> 'id' order by i.ordinality), array[]::text[])
      into v_expected
    from pg_catalog.jsonb_array_elements(coalesce(p_question -> 'items','[]'::jsonb))
      with ordinality i(value, ordinality);
    select coalesce(pg_catalog.array_agg(x.value order by x.ordinality), array[]::text[])
      into v_actual
    from pg_catalog.jsonb_array_elements_text(p_answer)
      with ordinality x(value, ordinality);
    return pg_catalog.cardinality(v_expected) > 0 and v_expected = v_actual;
  elsif v_type = 'shortanswer' then
    if pg_catalog.jsonb_typeof(p_answer) <> 'string' then return false; end if;
    v_text := pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(p_answer #>> '{}'), '[[:space:]]+', '', 'g'));
    return exists(
      select 1
      from pg_catalog.jsonb_array_elements_text(coalesce(p_question -> 'answers','[]'::jsonb)) a(value)
      where pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(a.value), '[[:space:]]+', '', 'g')) = v_text
        and v_text <> ''
    );
  end if;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION private.quiz_live_submit_response_impl(p_session_id uuid, p_participant_id uuid, p_question_index integer, p_answer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.quiz_live_sessions%rowtype;
  v_question jsonb;
  v_state jsonb;
  v_new_states jsonb;
  v_type text;
  v_ids text[];
  v_expected integer;
  v_mode text;
  v_arrived timestamptz := clock_timestamp();
  v_received timestamptz;
  v_entry uuid;
  v_existing public.quiz_live_responses%rowtype;
begin
  select * into v_session from public.quiz_live_sessions s
  where s.id=p_session_id
    and exists(select 1 from public.quiz_live_participants p where p.id=p_participant_id and p.session_id=s.id)
  for update of s;
  if not found then return jsonb_build_object('ok',false,'error','SESSION_NOT_FOUND'); end if;
  if p_question_index is null or v_session.status<>'running' or p_question_index<>v_session.current_index
     or p_question_index<0 or p_question_index>=pg_catalog.jsonb_array_length(v_session.quiz_snapshot -> 'questions') then
    return jsonb_build_object('ok',false,'error','QUESTION_NOT_ACTIVE');
  end if;

  v_received := clock_timestamp();
  v_state := coalesce(v_session.question_states -> p_question_index,'{}'::jsonb);
  v_mode := coalesce(v_state->>'mode','classic');
  if v_mode in ('buzzer','speed') then
    select * into v_existing from public.quiz_live_responses where session_id=p_session_id and participant_id=p_participant_id and question_index=p_question_index;
    if found then return jsonb_build_object('ok',true,'already_submitted',true,'submitted_at',v_existing.submitted_at); end if;
  end if;
  if v_session.quiz_snapshot->>'rules_version'='1' and (v_state->>'opened_at' is null or v_arrived<(v_state->>'opened_at')::timestamptz) then
    return jsonb_build_object('ok',false,'error','ROUND_NOT_OPEN');
  end if;
  if coalesce((v_state ->> 'revealed')::boolean,false) or coalesce((v_state ->> 'locked')::boolean,false) then
    return jsonb_build_object('ok',false,'error','QUESTION_LOCKED');
  end if;
  if nullif(v_state ->> 'timer_deadline','') is not null and (v_state ->> 'timer_deadline')::timestamptz <= pg_catalog.clock_timestamp() then
    v_state := pg_catalog.jsonb_set(pg_catalog.jsonb_set(v_state,'{locked}','true'::jsonb,true),'{timer_deadline}','null'::jsonb,true);
    v_new_states := pg_catalog.jsonb_set(v_session.question_states,array[p_question_index::text],v_state,true);
    update public.quiz_live_sessions set question_states=v_new_states,updated_at=pg_catalog.now() where id=v_session.id;
    return jsonb_build_object('ok',false,'error','QUESTION_LOCKED');
  end if;

  v_question := v_session.quiz_snapshot -> 'questions' -> p_question_index;
  v_type := v_question ->> 'type';
  if v_type='pin' and v_question->>'pinSource'='map' then
    if not private.quiz_pin_map_answer(p_answer) then return jsonb_build_object('ok',false,'error','INVALID_ANSWER');end if;
    -- Map pins store only the tapped place.
    p_answer:=jsonb_build_object('lat',round((p_answer->>'lat')::numeric,5),'lng',round((p_answer->>'lng')::numeric,5));
  elsif v_type='pin' then
    if not private.quiz_pin_point(p_answer) then return jsonb_build_object('ok',false,'error','INVALID_ANSWER');end if;
    -- Store only coordinates; callers cannot submit scores, targets or other fields.
    p_answer:=jsonb_build_object('x',p_answer->'x','y',p_answer->'y');
  elsif v_mode='buzzer' then
    if p_answer is distinct from '{"buzz":true}'::jsonb then return jsonb_build_object('ok',false,'error','INVALID_ANSWER'); end if;
  elsif v_type='single' then
    if pg_catalog.jsonb_typeof(p_answer)<>'string' or not exists(
      select 1 from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'options','[]'::jsonb)) o(value)
      where o.value ->> 'id'=p_answer #>> '{}'
    ) then return jsonb_build_object('ok',false,'error','INVALID_ANSWER'); end if;
  elsif v_type='multiple' then
    if pg_catalog.jsonb_typeof(p_answer)<>'array' or pg_catalog.jsonb_array_length(p_answer)<1 then
      return jsonb_build_object('ok',false,'error','INVALID_ANSWER');
    end if;
    if exists(
      select 1 from pg_catalog.jsonb_array_elements_text(p_answer) v(value)
      where not exists(select 1 from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'options','[]'::jsonb)) o(value) where o.value ->> 'id'=v.value)
    ) then return jsonb_build_object('ok',false,'error','INVALID_ANSWER'); end if;
    select pg_catalog.array_agg(v.value) into v_ids from pg_catalog.jsonb_array_elements_text(p_answer) v(value);
    if pg_catalog.cardinality(v_ids) <> (select count(distinct x) from pg_catalog.unnest(v_ids) x) then
      return jsonb_build_object('ok',false,'error','INVALID_ANSWER');
    end if;
  elsif v_type='truefalse' then
    if pg_catalog.jsonb_typeof(p_answer)<>'boolean' then return jsonb_build_object('ok',false,'error','INVALID_ANSWER'); end if;
  elsif v_type='ranking' then
    if pg_catalog.jsonb_typeof(p_answer)<>'array' then return jsonb_build_object('ok',false,'error','INVALID_ANSWER'); end if;
    select pg_catalog.array_agg(v.value order by v.ordinality) into v_ids from pg_catalog.jsonb_array_elements_text(p_answer) with ordinality v(value,ordinality);
    select pg_catalog.jsonb_array_length(coalesce(v_question -> 'items','[]'::jsonb)) into v_expected;
    if coalesce(pg_catalog.cardinality(v_ids),0)<>v_expected
       or pg_catalog.cardinality(v_ids)<>(select count(distinct x) from pg_catalog.unnest(v_ids) x)
       or exists(select 1 from pg_catalog.unnest(v_ids) x where not exists(select 1 from pg_catalog.jsonb_array_elements(coalesce(v_question -> 'items','[]'::jsonb)) i(value) where i.value ->> 'id'=x)) then
      return jsonb_build_object('ok',false,'error','INVALID_ANSWER');
    end if;
  elsif v_type='shortanswer' then
    if pg_catalog.jsonb_typeof(p_answer)<>'string' or pg_catalog.char_length(p_answer #>> '{}')>2000
       or pg_catalog.char_length(pg_catalog.btrim(p_answer #>> '{}'))=0 then
      return jsonb_build_object('ok',false,'error','INVALID_ANSWER');
    end if;
  else return jsonb_build_object('ok',false,'error','INVALID_QUESTION_TYPE');
  end if;

  insert into public.quiz_live_responses(session_id,participant_id,question_index,answer,submitted_at,is_correct,awarded_points,evaluated_at)
  values(v_session.id,p_participant_id,p_question_index,p_answer,v_received,null,0,null)
  on conflict(session_id,participant_id,question_index) do update
    set answer=excluded.answer,submitted_at=excluded.submitted_at,is_correct=null,awarded_points=0,evaluated_at=null
  returning id into v_entry;
  if v_mode in ('buzzer','speed') and v_state->>'active_response_id' is null then
    select id into v_entry from public.quiz_live_responses where session_id=p_session_id and question_index=p_question_index and evaluated_at is null order by submitted_at,id limit 1;
    v_state := v_state || jsonb_build_object('active_response_id',v_entry,'shown_ids',coalesce(v_state->'shown_ids','[]'::jsonb)||to_jsonb(v_entry));
    update public.quiz_live_sessions set question_states=jsonb_set(question_states,array[p_question_index::text],v_state),updated_at=clock_timestamp() where id=p_session_id;
  end if;
  update public.quiz_live_participants set last_seen_at=pg_catalog.now() where id=p_participant_id;
  return jsonb_build_object('ok',true,'submitted_at',v_received);
end;
$function$;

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
      -- Map pins: the start view only; place and area (without the outline) after the reveal.
      if v_question->>'pinSource'='map' then
        v_safe_question:=v_safe_question-'media_id'-'media_name'-'pinAspect'-'pinTarget'||jsonb_build_object('pinSource','map','mapView',v_question->'mapTarget'->'view');
        if v_revealed then v_safe_question:=v_safe_question||jsonb_build_object('mapTarget',jsonb_build_object('lat',v_question->'mapTarget'->'lat','lng',v_question->'mapTarget'->'lng','area',nullif(v_question->'mapTarget'->'area','null'::jsonb)-'rings'));end if;
      end if;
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

CREATE OR REPLACE FUNCTION public.quiz_live_reveal_question(p_session_id uuid, p_question_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.quiz_live_sessions%rowtype;
  v_state jsonb;
  v_states jsonb;
  v_question jsonb;
  v_row record;
  v_correct boolean;
  v_points numeric(10,2);
  v_best numeric;
  v_closest boolean;
begin
  select * into v_session from public.quiz_live_sessions where id=p_session_id for update;
  if not found or v_session.owner_id is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','NOT_OWNER'); end if;
  if p_question_index<0 or p_question_index>=pg_catalog.jsonb_array_length(v_session.quiz_snapshot -> 'questions')
     or p_question_index<>v_session.current_index or v_session.status<>'running' then
    return jsonb_build_object('ok',false,'error','QUESTION_NOT_ACTIVE');
  end if;
  v_state := coalesce(v_session.question_states -> p_question_index,'{}'::jsonb);
  if coalesce((v_state ->> 'revealed')::boolean,false) then return jsonb_build_object('ok',true,'already_revealed',true); end if;

  v_state := pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_catalog.jsonb_set(v_state,'{locked}','true'::jsonb,true),'{revealed}','true'::jsonb,true),'{timer_deadline}','null'::jsonb,true);
  v_states := pg_catalog.jsonb_set(v_session.question_states,array[p_question_index::text],v_state,true);
  update public.quiz_live_sessions set question_states=v_states,updated_at=pg_catalog.now() where id=p_session_id;

  v_question := v_session.quiz_snapshot -> 'questions' -> p_question_index;
  v_points := greatest(0,coalesce((v_question ->> 'points')::numeric,0));
  -- Map pin with a single place: the closest tip (ties included) is correct.
  v_closest := v_question->>'type'='pin' and v_question->>'pinSource'='map' and v_question->'mapTarget'->'area'->>'type' is null and private.quiz_pin_valid(v_question);
  if v_closest then
    select min(private.quiz_pin_map_distance(v_question,r.answer)) into v_best from public.quiz_live_responses r
      where r.session_id=p_session_id and r.question_index=p_question_index and private.quiz_pin_map_answer(r.answer);
  end if;
  for v_row in select r.id,r.answer from public.quiz_live_responses r
    where r.session_id=p_session_id and r.question_index=p_question_index
  loop
    v_correct := case when coalesce(v_state->>'mode','classic') in ('buzzer','speed') then false
      when v_closest then private.quiz_pin_map_answer(v_row.answer) and private.quiz_pin_map_distance(v_question,v_row.answer)<=v_best+0.05
      else private.quiz_live_is_correct(v_question,v_row.answer) end;
    update public.quiz_live_responses
      set is_correct=v_correct,awarded_points=case when v_correct then v_points else 0 end,evaluated_at=pg_catalog.now()
      where id=v_row.id;
  end loop;
  return jsonb_build_object('ok',true,'already_revealed',false);
end;
$function$;

revoke all on function private.quiz_live_is_correct(jsonb,jsonb),private.quiz_live_submit_response_impl(uuid,uuid,integer,jsonb),private.quiz_live_student_state_impl(uuid,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
