-- Générique : base de données Supabase
-- À coller dans Supabase > SQL Editor > New query, puis "Run". Peut être relancé sans risque.

create table if not exists public.gen_shows (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  type       text not null check (type in ('tv','movie')),
  tmdb_id    int  not null,
  data       jsonb not null default '{}'::jsonb,   -- fiche TMDB mise en cache (titre, affiche, saisons…)
  fav        boolean not null default false,
  lists      text[] not null default '{}',
  rating     smallint not null default 0,
  note       text not null default '',
  dropped    boolean not null default false,
  watched_at timestamptz,                           -- films : date de visionnage
  added_at   timestamptz not null default now(),
  last_at    timestamptz,
  primary key (user_id, type, tmdb_id)
);

create table if not exists public.gen_episodes (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  tmdb_id    int not null,
  season     int not null,
  episode    int not null,
  watched_at timestamptz not null default now(),
  source     text not null default 'app',          -- 'app', 'import' ou 'iptv'
  primary key (user_id, tmdb_id, season, episode)
);

create table if not exists public.gen_settings (
  user_id    uuid primary key default auth.uid() references auth.users on delete cascade,
  tmdb_key   text not null default '',
  sync_token uuid not null default gen_random_uuid() unique  -- jeton du lecteur IPTV
);

alter table public.gen_shows    enable row level security;
alter table public.gen_episodes enable row level security;
alter table public.gen_settings enable row level security;

drop policy if exists "mes series"   on public.gen_shows;
drop policy if exists "mes episodes" on public.gen_episodes;
drop policy if exists "mes reglages" on public.gen_settings;
create policy "mes series"   on public.gen_shows    for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "mes episodes" on public.gen_episodes for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "mes reglages" on public.gen_settings for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Point d'entrée du lecteur IPTV : marque un épisode ou un film comme vu avec le jeton de synchronisation.
-- POST {URL}/rest/v1/rpc/gen_iptv_mark_watched  (en-têtes apikey + Authorization: Bearer <clé anon>)
-- corps : {"p_token":"…","p_type":"tv","p_tmdb_id":95396,"p_season":1,"p_episode":3,"p_title":"Severance"}
create or replace function public.gen_iptv_mark_watched(
  p_token uuid, p_type text, p_tmdb_id int,
  p_season int default null, p_episode int default null, p_title text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  if p_type = 'tv' and (p_season is null or p_episode is null) then raise exception 'saison et episode requis'; end if;

  insert into gen_shows (user_id, type, tmdb_id, data, last_at, watched_at)
  values (uid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, '')), now(),
          case when p_type = 'movie' then now() end)
  on conflict (user_id, type, tmdb_id) do update
    set last_at = now(),
        watched_at = case when gen_shows.type = 'movie' then coalesce(gen_shows.watched_at, now()) else gen_shows.watched_at end;

  if p_type = 'tv' then
    insert into gen_episodes (user_id, tmdb_id, season, episode, source)
    values (uid, p_tmdb_id, p_season, p_episode, 'iptv')
    on conflict do nothing;
  end if;
  return 'ok';
end $$;

revoke all on function public.gen_iptv_mark_watched(uuid, text, int, int, int, text) from public;
grant execute on function public.gen_iptv_mark_watched(uuid, text, int, int, int, text) to anon, authenticated;

-- ============================================================ v2 : notes d'épisodes, abonnements, notifications, listes partagées
alter table public.gen_episodes add column if not exists rating smallint not null default 0;
alter table public.gen_episodes add column if not exists note   text     not null default '';
alter table public.gen_settings add column if not exists providers int[] not null default '{}';  -- mes plateformes (ids TMDB)

-- Abonnements aux notifications (un par appareil)
create table if not exists public.gen_push (
  endpoint   text primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
alter table public.gen_push enable row level security;
drop policy if exists "mes appareils" on public.gen_push;
create policy "mes appareils" on public.gen_push for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Épisodes déjà annoncés (rempli par la fonction gen-notify, pas lisible depuis l'app)
create table if not exists public.gen_notified (
  user_id uuid not null references auth.users on delete cascade,
  tmdb_id int not null, season int not null, episode int not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, tmdb_id, season, episode)
);
alter table public.gen_notified enable row level security;

-- Listes partagées
create table if not exists public.gen_lists (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users on delete cascade,
  owner_email text not null default coalesce(auth.jwt() ->> 'email', ''),
  name        text not null check (length(name) between 1 and 60),
  created_at  timestamptz not null default now()
);
create table if not exists public.gen_list_members (
  list_id uuid not null references public.gen_lists on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  email   text not null default '',
  primary key (list_id, user_id)
);
create table if not exists public.gen_list_items (
  list_id        uuid not null references public.gen_lists on delete cascade,
  type           text not null check (type in ('tv','movie')),
  tmdb_id        int  not null,
  data           jsonb not null default '{}'::jsonb,
  added_by       uuid not null default auth.uid() references auth.users on delete cascade,
  added_by_email text not null default coalesce(auth.jwt() ->> 'email', ''),
  added_at       timestamptz not null default now(),
  primary key (list_id, type, tmdb_id)
);
alter table public.gen_lists        enable row level security;
alter table public.gen_list_members enable row level security;
alter table public.gen_list_items   enable row level security;

create or replace function public.gen_is_member(p_list uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from gen_lists where id = p_list and owner = auth.uid())
      or exists (select 1 from gen_list_members where list_id = p_list and user_id = auth.uid());
$$;
revoke all on function public.gen_is_member(uuid) from public, anon;
grant execute on function public.gen_is_member(uuid) to authenticated;

drop policy if exists "voir mes listes"      on public.gen_lists;
drop policy if exists "creer une liste"      on public.gen_lists;
drop policy if exists "gerer ma liste"       on public.gen_lists;
drop policy if exists "supprimer ma liste"   on public.gen_lists;
create policy "voir mes listes"    on public.gen_lists for select using (public.gen_is_member(id));
create policy "creer une liste"    on public.gen_lists for insert with check (owner = auth.uid());
create policy "gerer ma liste"     on public.gen_lists for update using (owner = auth.uid()) with check (owner = auth.uid());
create policy "supprimer ma liste" on public.gen_lists for delete using (owner = auth.uid());

drop policy if exists "voir les membres"   on public.gen_list_members;
drop policy if exists "retirer un membre"  on public.gen_list_members;
create policy "voir les membres"  on public.gen_list_members for select using (public.gen_is_member(list_id));
create policy "retirer un membre" on public.gen_list_members for delete
  using (user_id = auth.uid() or exists (select 1 from public.gen_lists l where l.id = list_id and l.owner = auth.uid()));

drop policy if exists "titres des listes" on public.gen_list_items;
create policy "titres des listes" on public.gen_list_items for all
  using (public.gen_is_member(list_id)) with check (public.gen_is_member(list_id));

-- Inviter quelqu'un (qui a déjà un compte) dans une de mes listes, par son email
create or replace function public.gen_list_add_member(p_list uuid, p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid; e text := lower(trim(p_email));
begin
  if not exists (select 1 from gen_lists where id = p_list and owner = auth.uid()) then raise exception 'Seul le créateur de la liste peut inviter'; end if;
  select id into uid from auth.users where lower(email) = e;
  if uid is null then raise exception 'Aucun compte avec cet email'; end if;
  if uid = auth.uid() then raise exception 'Tu es déjà dans la liste'; end if;
  insert into gen_list_members (list_id, user_id, email) values (p_list, uid, e) on conflict do nothing;
  return 'ok';
end $$;
revoke all on function public.gen_list_add_member(uuid, text) from public, anon;
grant execute on function public.gen_list_add_member(uuid, text) to authenticated;

-- Secrets de Générique (clés de notification, clé du cron), lus seulement par la fonction gen-notify
create or replace function public.gen_secret(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name and p_name like 'gen\_%' limit 1;
$$;
revoke all on function public.gen_secret(text) from public, anon, authenticated;
grant execute on function public.gen_secret(text) to service_role;
