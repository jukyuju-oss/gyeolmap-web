-- 무료 회원 다시 보기 기간: 열람한 날의 다음 주 같은 요일 23:59(한국 시간)까지.
-- 열람일 + 8일 00:00(한국 시간)에 자동 만료된다.
begin;

-- 다시 볼 수 있는 마지막 날(한국 시간 기준 날짜). 기간을 바꿀 때는 이 함수만 고친다.
create function gyeolmap_private.review_last_day(opened_day date) returns date
language sql immutable set search_path = '' as $$
  select opened_day + 7
$$;
revoke execute on function gyeolmap_private.review_last_day(date) from public, anon, authenticated;

create or replace function public.open_learning_set(requested_set uuid default null, first_line_hash text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
        current_day date := (now() at time zone 'Asia/Seoul')::date;
        selected gyeolmap_private.learning_sets%rowtype;
        first_opened date;
        new_open boolean;
begin
  -- Serialize openings per member, including from different devices.
  perform 1 from gyeolmap_private.members where user_id = uid for update;
  if not found then raise exception 'Member access required' using errcode = '42501'; end if;
  if first_line_hash is not null then
    select s.* into selected from gyeolmap_private.learning_sets s
      where s.first_line_hash = open_learning_set.first_line_hash
        and s.published and s.release_day <= current_day;
  elsif requested_set is null then
    select s.* into selected from gyeolmap_private.opened_sets o
      join gyeolmap_private.learning_sets s on s.id = o.set_id
      where o.user_id = uid and o.opened_day = current_day and s.published;
    if not found then
      select s.* into selected from gyeolmap_private.learning_sets s
        where s.published and s.release_day <= current_day
          and not exists (select 1 from gyeolmap_private.opened_sets o where o.user_id = uid and o.set_id = s.id)
        order by s.release_day desc, s.id limit 1;
    end if;
  else
    select s.* into selected from gyeolmap_private.learning_sets s where s.id = requested_set
      and s.published and s.release_day <= current_day
      and exists (select 1 from gyeolmap_private.opened_sets o where o.user_id = uid and o.set_id = s.id);
  end if;
  if selected.id is null then return jsonb_build_object('status', 'unavailable'); end if;
  select o.opened_day into first_opened from gyeolmap_private.opened_sets o
    where o.user_id = uid and o.set_id = selected.id;
  new_open := first_opened is null;
  if not new_open and current_day > gyeolmap_private.review_last_day(first_opened) then
    return jsonb_build_object('status', 'expired', 'last_day', gyeolmap_private.review_last_day(first_opened));
  end if;
  if new_open then
    if exists (select 1 from gyeolmap_private.opened_sets where user_id = uid and opened_day = current_day) then
      return jsonb_build_object('status', 'daily_limit');
    end if;
    insert into gyeolmap_private.opened_sets(user_id, set_id, opened_day) values(uid, selected.id, current_day);
    first_opened := current_day;
  end if;
  insert into gyeolmap_private.daily_counts as d(day, new_sets, reviews)
    values(current_day, new_open::integer, (not new_open)::integer)
    on conflict (day) do update set new_sets = d.new_sets + excluded.new_sets, reviews = d.reviews + excluded.reviews;
  return jsonb_build_object('status', 'ok', 'title', selected.title, 'study_text', selected.study_text, 'is_new', new_open,
    'last_day', gyeolmap_private.review_last_day(first_opened));
end;
$$;

-- 반환 형식이 바뀌므로 다시 만든다. 만료된 세트는 목록에서 빠진다.
drop function public.my_learning_history();
create function public.my_learning_history() returns table(set_id uuid, title text, last_day date)
language sql stable security definer set search_path = '' as $$
  select s.id, s.title, gyeolmap_private.review_last_day(o.opened_day)
  from gyeolmap_private.opened_sets o
  join gyeolmap_private.learning_sets s on s.id = o.set_id
  where o.user_id = auth.uid() and s.published
    and gyeolmap_private.review_last_day(o.opened_day) >= (now() at time zone 'Asia/Seoul')::date
  order by o.opened_day desc, s.title
$$;
revoke execute on function public.my_learning_history() from public, anon, authenticated;
grant execute on function public.my_learning_history() to authenticated;
commit;
