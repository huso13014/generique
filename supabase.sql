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
