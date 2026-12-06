-- ============================================================ v3 : lien dans les deux sens avec le lecteur IPTV
-- (à exécuter après supabase.sql ; idempotent)

-- Titres de ma liste trouvés dans le catalogue de mon fournisseur IPTV (envoyés par le lecteur)
create table if not exists public.gen_iptv_avail (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  type    text not null check (type in ('tv','movie')),
  tmdb_id int  not null,
  primary key (user_id, type, tmdb_id)
);
alter table public.gen_iptv_avail enable row level security;
drop policy if exists gen_iptv_avail_own on public.gen_iptv_avail;
create policy gen_iptv_avail_own on public.gen_iptv_avail for select using (user_id = auth.uid());

alter table public.gen_settings add column if not exists iptv_seen_at timestamptz;  -- dernier passage du lecteur

-- Le lecteur lit ma liste : titres (pour les retrouver dans son catalogue) et épisodes vus.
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
        'dropped', dropped, 'watched', watched_at is not null, 'last_at', last_at, 'added_at', added_at)), '[]'::jsonb)
      from gen_shows where user_id = uid),
    'eps', (select coalesce(jsonb_agg(jsonb_build_array(tmdb_id, season, episode)), '[]'::jsonb)
      from gen_episodes where user_id = uid));
end $$;

-- Le lecteur dit lesquels de mes titres sont dans son catalogue : [["tv",95396],["movie",693134],…]
create or replace function public.gen_iptv_set_avail(p_token uuid, p_items jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare uid uuid; n int;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  delete from gen_iptv_avail where user_id = uid;
  insert into gen_iptv_avail (user_id, type, tmdb_id)
    select uid, x->>0, (x->>1)::int from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
    where x->>0 in ('tv','movie') and (x->>1) ~ '^[0-9]+$'
    on conflict do nothing;
  get diagnostics n = row_count;
  update gen_settings set iptv_seen_at = now() where user_id = uid;
  return n;
end $$;

revoke all on function public.gen_iptv_state(uuid) from public;
revoke all on function public.gen_iptv_set_avail(uuid, jsonb) from public;
grant execute on function public.gen_iptv_state(uuid) to anon, authenticated;
grant execute on function public.gen_iptv_set_avail(uuid, jsonb) to anon, authenticated;
