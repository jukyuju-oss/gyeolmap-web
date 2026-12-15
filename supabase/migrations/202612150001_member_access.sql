begin;
create schema if not exists gyeolmap_private;
revoke all on schema gyeolmap_private from public, anon, authenticated;
create extension if not exists pgcrypto with schema extensions;

create table gyeolmap_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kakao_id text not null unique,
  agreed_version text not null,
  agreed_at timestamptz not null default now()
);
create table gyeolmap_private.learning_sets (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  study_text text not null,
  first_line_hash text unique check (first_line_hash ~ '^[0-9a-f]{64}$'),
  release_day date not null,
  published boolean not null default false
);
create table gyeolmap_private.opened_sets (
  user_id uuid not null references gyeolmap_private.members(user_id) on delete cascade,
  set_id uuid not null references gyeolmap_private.learning_sets(id) on delete cascade,
  opened_day date not null,
  primary key (user_id, set_id),
  unique (user_id, opened_day)
);
create table gyeolmap_private.rejoin_holds (
  key_hash text primary key,
  expires_at timestamptz not null
);
create table gyeolmap_private.admins (
  user_id uuid primary key references gyeolmap_private.members(user_id) on delete cascade
);
create table gyeolmap_private.daily_counts (
  day date primary key,
  signups bigint not null default 0,
  new_sets bigint not null default 0,
  reviews bigint not null default 0
);

alter table gyeolmap_private.members enable row level security;
alter table gyeolmap_private.learning_sets enable row level security;
alter table gyeolmap_private.opened_sets enable row level security;
alter table gyeolmap_private.rejoin_holds enable row level security;
alter table gyeolmap_private.admins enable row level security;
alter table gyeolmap_private.daily_counts enable row level security;
revoke all on all tables in schema gyeolmap_private from public, anon, authenticated;

create function gyeolmap_private.kakao_hash(kakao_id text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare secret text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets
    where name = 'gyeolmap_rejoin_hmac' limit 1;
  if length(coalesce(secret, '')) < 32 then raise exception 'Rejoin secret is missing'; end if;
  return encode(extensions.hmac(kakao_id, secret, 'sha256'), 'hex');
end;
$$;
revoke execute on function gyeolmap_private.kakao_hash(text) from public, anon, authenticated;

create function public.my_member_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('registered', true)
  from gyeolmap_private.members m where m.user_id = auth.uid()
$$;

create function public.register_kakao_member(agreed_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
        kakao text;
        current_day date := (now() at time zone 'Asia/Seoul')::date;
        added integer;
begin
  if uid is null or agreed_version is distinct from '2026-12-15-draft' then
    raise exception 'Verified identity and current consent are required' using errcode = '42501';
  end if;
  select i.provider_id into kakao from auth.identities i
    where i.user_id = uid and i.provider = 'custom:kakao-id';
  if kakao is null or kakao = '' then return jsonb_build_object('status', 'missing_kakao_identity'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(kakao, 1401));
  if exists (select 1 from gyeolmap_private.rejoin_holds where key_hash = gyeolmap_private.kakao_hash(kakao) and expires_at > now()) then
    return jsonb_build_object('status', 'rejoin_blocked');
  end if;
  insert into gyeolmap_private.members(user_id, kakao_id, agreed_version)
    values(uid, kakao, agreed_version) on conflict (user_id) do nothing;
  get diagnostics added = row_count;
  if added = 1 then
    insert into gyeolmap_private.daily_counts as d(day, signups) values (current_day, 1)
      on conflict (day) do update set signups = d.signups + 1;
  end if;
  return (select jsonb_build_object('status', 'ok', 'profile', jsonb_build_object('registered', true)) from gyeolmap_private.members m where m.user_id = uid);
end;
$$;

create function public.open_learning_set(requested_set uuid default null, first_line_hash text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
        current_day date := (now() at time zone 'Asia/Seoul')::date;
        selected gyeolmap_private.learning_sets%rowtype;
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
  new_open := not exists (select 1 from gyeolmap_private.opened_sets o where o.user_id = uid and o.set_id = selected.id);
  if new_open then
    if exists (select 1 from gyeolmap_private.opened_sets where user_id = uid and opened_day = current_day) then
      return jsonb_build_object('status', 'daily_limit');
    end if;
    insert into gyeolmap_private.opened_sets(user_id, set_id, opened_day) values(uid, selected.id, current_day);
  end if;
  insert into gyeolmap_private.daily_counts as d(day, new_sets, reviews)
    values(current_day, new_open::integer, (not new_open)::integer)
    on conflict (day) do update set new_sets = d.new_sets + excluded.new_sets, reviews = d.reviews + excluded.reviews;
  return jsonb_build_object('status', 'ok', 'title', selected.title, 'study_text', selected.study_text, 'is_new', new_open);
end;
$$;

create function public.my_learning_history() returns table(set_id uuid, title text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.title from gyeolmap_private.opened_sets o
  join gyeolmap_private.learning_sets s on s.id = o.set_id
  where o.user_id = auth.uid() and s.published order by o.opened_day desc, s.title
$$;

create function public.admin_daily_counts(target_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare totals gyeolmap_private.daily_counts%rowtype;
begin
  if not exists (select 1 from gyeolmap_private.admins where user_id = auth.uid()) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  select * into totals from gyeolmap_private.daily_counts where day = target_day;
  return jsonb_build_object('signups', coalesce(totals.signups,0), 'new_sets', coalesce(totals.new_sets,0), 'reviews', coalesce(totals.reviews,0));
end;
$$;

create function gyeolmap_private.remove_member(target_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare kakao text;
        expires timestamptz := (((now() at time zone 'Asia/Seoul')::date + 1)::timestamp at time zone 'Asia/Seoul');
begin
  select kakao_id into kakao from gyeolmap_private.members where user_id = target_user;
  if kakao is null then raise exception 'Member not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(kakao, 1401));
  insert into gyeolmap_private.rejoin_holds(key_hash, expires_at)
    values (gyeolmap_private.kakao_hash(kakao), expires)
    on conflict (key_hash) do update set expires_at = excluded.expires_at;
  delete from auth.users where id = target_user;
end;
$$;
revoke execute on function gyeolmap_private.remove_member(uuid) from public, anon, authenticated;

revoke execute on function public.my_member_profile(), public.register_kakao_member(text),
  public.open_learning_set(uuid, text), public.my_learning_history(), public.admin_daily_counts(date) from public, anon, authenticated;
grant execute on function public.my_member_profile(), public.register_kakao_member(text),
  public.open_learning_set(uuid, text), public.my_learning_history(), public.admin_daily_counts(date) to authenticated;
commit;
