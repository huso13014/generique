-- ============================================================ v4 : « Revoir » (films et séries vus plusieurs fois)
-- (à exécuter après supabase.sql et gen-v3.sql ; idempotent)

-- views   : visionnages complets en plus du premier (film revu, série revue en entier)
-- rewatch : revisionnage d'une série en cours : {"since": "2026-12-09T20:00:00Z", "eps": ["1:1", "1:2", …]} (null : aucun)
alter table public.gen_shows add column if not exists views smallint not null default 0;
alter table public.gen_shows add column if not exists rewatch jsonb;

-- Épisodes sortis d'une série d'après la fiche TMDB mise en cache (même calcul que aired() dans app.js).
create or replace function public.gen_aired_total(d jsonb)
returns int language sql immutable as $$
  select coalesce(sum(case
    when d->'last_air' is null or jsonb_typeof(d->'last_air') <> 'object' then 0
    when (x->>'n')::int < (d->'last_air'->>'s')::int then (x->>'count')::int
    when (x->>'n')::int = (d->'last_air'->>'s')::int then least((x->>'count')::int, (d->'last_air'->>'e')::int)
    else 0 end), 0)::int
  from jsonb_array_elements(case when jsonb_typeof(d->'seasons') = 'array' then d->'seasons' else '[]'::jsonb end) x
  where (x->>'n')::int > 0;
$$;

-- Le lecteur IPTV marque un épisode ou un film vu. En plus de la v1 :
--  - série en cours de revisionnage : l'épisode compte comme revu ; tous revus = une fois de plus ;
--  - film déjà vu il y a plus de 3 h : une fois de plus.
create or replace function public.gen_iptv_mark_watched(
  p_token uuid, p_type text, p_tmdb_id int,
  p_season int default null, p_episode int default null, p_title text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid; r gen_shows; k text; eps jsonb;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  if p_type = 'tv' and (p_season is null or p_episode is null) then raise exception 'saison et episode requis'; end if;

  select * into r from gen_shows where user_id = uid and type = p_type and tmdb_id = p_tmdb_id;

  if p_type = 'movie' and r.watched_at is not null and coalesce(r.last_at, r.watched_at) < now() - interval '3 hours' then
    update gen_shows set views = views + 1 where user_id = uid and type = p_type and tmdb_id = p_tmdb_id;
  end if;

  if p_type = 'tv' and r.rewatch is not null and jsonb_typeof(r.rewatch) = 'object' then
    k := p_season || ':' || p_episode;
    eps := coalesce(r.rewatch->'eps', '[]'::jsonb);
    if not eps ? k then eps := eps || to_jsonb(k); end if;
    if jsonb_array_length(eps) >= greatest(gen_aired_total(r.data), 1) then
      update gen_shows set views = views + 1, rewatch = null where user_id = uid and type = p_type and tmdb_id = p_tmdb_id;
    else
      update gen_shows set rewatch = jsonb_set(r.rewatch, '{eps}', eps) where user_id = uid and type = p_type and tmdb_id = p_tmdb_id;
    end if;
  end if;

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

-- gen_iptv_state renvoie aussi views, rewatch et ma note (le lecteur affiche « vu 2 fois », « revisionnage »).
create or replace function public.gen_iptv_state(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  update gen_settings set iptv_seen_at = now() where user_id = uid;
  return jsonb_build_object(
    'shows', (select coalesce(jsonb_agg(jsonb_build_object(
        'type', type, 'id', tmdb_id, 'title', data->>'title', 'original', data->>'original', 'year', data->>'year',
        'poster', data->>'poster', 'seasons', data->'seasons', 'last_air', data->'last_air',
        'dropped', dropped, 'watched', watched_at is not null, 'last_at', last_at, 'added_at', added_at,
        'views', views, 'rewatch', rewatch is not null, 'rating', rating)), '[]'::jsonb)
      from gen_shows where user_id = uid),
    'eps', (select coalesce(jsonb_agg(jsonb_build_array(tmdb_id, season, episode)), '[]'::jsonb)
      from gen_episodes where user_id = uid));
end $$;

revoke all on function public.gen_iptv_state(uuid) from public;
grant execute on function public.gen_iptv_state(uuid) to anon, authenticated;

-- Ma note (0 à 5 étoiles) mise dans le lecteur IPTV. Le titre est ajouté à ma liste s'il n'y est pas.
-- corps : {"p_token":"…","p_type":"movie","p_tmdb_id":693134,"p_rating":4,"p_title":"Dune"}
create or replace function public.gen_iptv_rate(p_token uuid, p_type text, p_tmdb_id int, p_rating int, p_title text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  insert into gen_shows (user_id, type, tmdb_id, data, rating)
  values (uid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, '')), greatest(0, least(5, p_rating)))
  on conflict (user_id, type, tmdb_id) do update set rating = greatest(0, least(5, p_rating));
  return 'ok';
end $$;

revoke all on function public.gen_iptv_rate(uuid, text, int, int, text) from public;
grant execute on function public.gen_iptv_rate(uuid, text, int, int, text) to anon, authenticated;
