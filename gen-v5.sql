-- ============================================================ v5 : Générique et le lecteur IPTV main dans la main
-- (à exécuter après supabase.sql, gen-v3.sql et gen-v4.sql ; idempotent : peut être relancé sans risque)
--
--  - appareils du lecteur (TV, tablette, PC) : ce qu'ils lisent, leur reprise, le temps d'écran des enfants ;
--  - commandes envoyées depuis Générique : « Regarder sur la TV », enregistrer un programme, minutes en plus ;
--  - notifications envoyées par le lecteur (enregistrement raté, disque plein, match, temps écoulé) ;
--  - rapports d'erreur du lecteur, notes d'épisodes, titres ajoutés depuis le lecteur, note perso ;
--  - listes partagées lues et remplies depuis le lecteur, synchro du lecteur hors de la maison ;
--  - bilan de l'année commun, défis, calendrier (iCal), séries regardées à deux, notes des proches ;
--  - clé TMDB partagée (pour ceux qui n'en ont pas).

create extension if not exists pg_net;

-- ------------------------------------------------------------ réglages en plus
alter table public.gen_settings add column if not exists iptv_stats jsonb not null default '{}'::jsonb;   -- {"2026": {...}} envoyé par le lecteur
alter table public.gen_settings add column if not exists goals jsonb not null default '{}'::jsonb;        -- {"2026": {"films": 50, "episodes": 500}}
alter table public.gen_settings add column if not exists ical_token uuid not null default gen_random_uuid();
alter table public.gen_settings add column if not exists share_ratings boolean not null default true;     -- mes notes visibles des proches
alter table public.gen_settings add column if not exists display_name text not null default '';
alter table public.gen_settings add column if not exists digest boolean not null default true;          -- résumé du dimanche
alter table public.gen_settings add column if not exists status_alerts boolean not null default true;   -- série annulée, renouvelée…

-- ------------------------------------------------------------ appareils du lecteur
create table if not exists public.gen_devices (
  user_id   uuid not null references auth.users on delete cascade,
  device_id text not null,
  name      text not null default '',
  os        text not null default '',
  version   text not null default '',
  state     jsonb not null default '{}'::jsonb,  -- {playing, resume[], kids[], rec[], tv}
  last_seen timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.gen_devices enable row level security;
drop policy if exists "mes appareils iptv" on public.gen_devices;
drop policy if exists "oublier un appareil iptv" on public.gen_devices;
create policy "mes appareils iptv" on public.gen_devices for select using (user_id = auth.uid());
create policy "oublier un appareil iptv" on public.gen_devices for delete using (user_id = auth.uid());

-- ------------------------------------------------------------ commandes Générique -> lecteur
create table if not exists public.gen_commands (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  device_id  text not null,                        -- appareil visé ('*' : le premier qui passe)
  kind       text not null check (kind in ('play', 'record', 'kids_extra', 'kids_stop', 'stop', 'message')),
  args       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  taken_at   timestamptz,
  done_at    timestamptz,
  result     text not null default ''
);
create index if not exists gen_commands_user on public.gen_commands (user_id, taken_at);
alter table public.gen_commands enable row level security;
drop policy if exists "mes commandes" on public.gen_commands;
create policy "mes commandes" on public.gen_commands for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Le lecteur passe toutes les 20 s environ : il dit qui il est et ce qu'il fait, et prend ses commandes.
-- corps : {"p_token":"…","p_device":"a1b2","p_name":"TV du salon","p_os":"android","p_version":"1.7.0","p_state":{…}}
create or replace function public.gen_iptv_poll(p_token uuid, p_device text, p_name text, p_os text, p_version text, p_state jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; cmds jsonb;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if length(coalesce(p_device, '')) not between 1 and 64 then raise exception 'appareil invalide'; end if;
  if octet_length(coalesce(p_state, '{}'::jsonb)::text) > 200000 then raise exception 'etat trop gros'; end if;
  insert into gen_devices (user_id, device_id, name, os, version, state, last_seen)
  values (uid, p_device, left(coalesce(p_name, ''), 60), left(coalesce(p_os, ''), 20), left(coalesce(p_version, ''), 20), coalesce(p_state, '{}'::jsonb), now())
  on conflict (user_id, device_id) do update
    set name = excluded.name, os = excluded.os, version = excluded.version, state = excluded.state, last_seen = now();
  with c as (
    update gen_commands set taken_at = now()
    where id in (select id from gen_commands
                 where user_id = uid and taken_at is null and (device_id = p_device or device_id = '*')
                   and created_at > now() - interval '2 hours'
                 order by id limit 10 for update skip locked)
    returning id, kind, args, created_at)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'args', args, 'at', created_at) order by id), '[]'::jsonb) into cmds from c;
  update gen_settings set iptv_seen_at = now() where user_id = uid;
  -- les vieilles commandes s'en vont
  delete from gen_commands where user_id = uid and created_at < now() - interval '7 days';
  return jsonb_build_object('commands', cmds, 'now', now());
end $$;

-- Le lecteur dit ce qu'il a fait d'une commande (« Lecture lancée sur la TV », « Rien trouvé dans le guide »…).
create or replace function public.gen_iptv_cmd_done(p_token uuid, p_id bigint, p_result text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  update gen_commands set done_at = now(), result = left(coalesce(p_result, ''), 500) where id = p_id and user_id = uid;
  return 'ok';
end $$;

-- ------------------------------------------------------------ notifications envoyées par le lecteur
create table if not exists public.gen_events (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  kind       text not null,                        -- rec_rate, disque_plein, match, temps_enfant…
  title      text not null,
  body       text not null default '',
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
alter table public.gen_events enable row level security;
drop policy if exists "mes evenements" on public.gen_events;
create policy "mes evenements" on public.gen_events for select using (user_id = auth.uid());

-- corps : {"p_token":"…","p_kind":"rec_rate","p_title":"Enregistrement raté","p_body":"Koh-Lanta sur TF1 : connexion perdue"}
create or replace function public.gen_iptv_event(p_token uuid, p_kind text, p_title text, p_body text default '')
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid; eid bigint; cle text;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if (select count(*) from gen_events where user_id = uid and created_at > now() - interval '1 hour') >= 20 then return 'trop'; end if;
  insert into gen_events (user_id, kind, title, body)
  values (uid, left(coalesce(p_kind, ''), 30), left(coalesce(p_title, ''), 120), left(coalesce(p_body, ''), 400))
  returning id into eid;
  -- envoi tout de suite par la fonction gen-notify (même clé que la tâche planifiée)
  select decrypted_secret into cle from vault.decrypted_secrets where name = 'gen_cron_cle' limit 1;
  if cle is not null then
    perform net.http_post(
      url := 'https://djctnlnyhswmrjalggru.supabase.co/functions/v1/gen-notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gen-cle', cle),
      body := jsonb_build_object('event', eid),
      timeout_milliseconds := 30000);
  end if;
  return 'ok';
end $$;

-- ------------------------------------------------------------ rapports d'erreur du lecteur
create table if not exists public.gen_reports (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  device     text not null default '',
  version    text not null default '',
  auto       boolean not null default false,
  text       text not null,
  created_at timestamptz not null default now()
);
alter table public.gen_reports enable row level security;
drop policy if exists "mes rapports" on public.gen_reports;
drop policy if exists "effacer mes rapports" on public.gen_reports;
create policy "mes rapports" on public.gen_reports for select using (user_id = auth.uid());
create policy "effacer mes rapports" on public.gen_reports for delete using (user_id = auth.uid());

create or replace function public.gen_iptv_report(p_token uuid, p_device text, p_version text, p_auto boolean, p_text text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if (select count(*) from gen_reports where user_id = uid and created_at > now() - interval '1 day') >= 30 then return 'trop'; end if;
  insert into gen_reports (user_id, device, version, auto, text)
  values (uid, left(coalesce(p_device, ''), 60), left(coalesce(p_version, ''), 20), coalesce(p_auto, false), left(coalesce(p_text, ''), 60000));
  delete from gen_reports where user_id = uid and id not in (select id from gen_reports where user_id = uid order by id desc limit 50);
  return 'ok';
end $$;

-- ------------------------------------------------------------ notes, ajouts, note perso depuis le lecteur
-- Note d'un épisode (étoiles mises à la fin de l'épisode dans le lecteur).
create or replace function public.gen_iptv_rate_ep(p_token uuid, p_tmdb_id int, p_season int, p_episode int, p_rating int, p_title text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid; v int := greatest(0, least(5, coalesce(p_rating, 0)));
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  insert into gen_shows (user_id, type, tmdb_id, data, last_at)
  values (uid, 'tv', p_tmdb_id, jsonb_build_object('title', coalesce(p_title, '')), now())
  on conflict (user_id, type, tmdb_id) do nothing;
  insert into gen_episodes (user_id, tmdb_id, season, episode, source, rating)
  values (uid, p_tmdb_id, p_season, p_episode, 'iptv', v)
  on conflict (user_id, tmdb_id, season, episode) do update set rating = v;
  return 'ok';
end $$;

-- « Prévenir quand il arrive » dans le lecteur : le titre va dans ma liste « À voir ».
create or replace function public.gen_iptv_add(p_token uuid, p_type text, p_tmdb_id int, p_title text default null, p_year text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  insert into gen_shows (user_id, type, tmdb_id, data)
  values (uid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, ''), 'year', coalesce(p_year, '')))
  on conflict (user_id, type, tmdb_id) do update set dropped = false;
  return 'ok';
end $$;

-- Ma note perso (texte) mise dans le lecteur.
create or replace function public.gen_iptv_note(p_token uuid, p_type text, p_tmdb_id int, p_note text, p_title text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  insert into gen_shows (user_id, type, tmdb_id, data, note)
  values (uid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, '')), left(coalesce(p_note, ''), 2000))
  on conflict (user_id, type, tmdb_id) do update set note = left(coalesce(p_note, ''), 2000);
  return 'ok';
end $$;

-- gen_iptv_state v5 : en plus ma note perso, mes listes et les listes partagées (rangées dans le lecteur).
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
        'views', views, 'rewatch', rewatch is not null, 'rating', rating, 'note', note, 'lists', lists, 'fav', fav)), '[]'::jsonb)
      from gen_shows where user_id = uid),
    'eps', (select coalesce(jsonb_agg(jsonb_build_array(tmdb_id, season, episode)), '[]'::jsonb)
      from gen_episodes where user_id = uid),
    'shared', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'items',
        (select coalesce(jsonb_agg(jsonb_build_object('type', i.type, 'id', i.tmdb_id, 'title', i.data->>'title',
            'original', i.data->>'original', 'year', i.data->>'year', 'poster', i.data->>'poster', 'by', i.added_by_email)
            order by i.added_at desc), '[]'::jsonb) from gen_list_items i where i.list_id = l.id))), '[]'::jsonb)
      from gen_lists l
      where l.owner = uid or exists (select 1 from gen_list_members m where m.list_id = l.id and m.user_id = uid)));
end $$;

-- Ajouter / retirer un titre d'une de mes listes (étiquette) ou d'une liste partagée, depuis le lecteur.
-- p_list : nom de ma liste, ou id (uuid) d'une liste partagée.
create or replace function public.gen_iptv_list(p_token uuid, p_list text, p_type text, p_tmdb_id int, p_on boolean,
  p_title text default null, p_year text default null, p_poster text default null)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid; lid uuid; mail text;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_type not in ('tv','movie') then raise exception 'type invalide'; end if;
  if p_list ~ '^[0-9a-f-]{36}$' then
    lid := p_list::uuid;
    if not exists (select 1 from gen_lists where id = lid and (owner = uid or exists (select 1 from gen_list_members where list_id = lid and user_id = uid))) then
      raise exception 'liste inconnue';
    end if;
    if p_on then
      select email into mail from auth.users where id = uid;
      insert into gen_list_items (list_id, type, tmdb_id, data, added_by, added_by_email)
      values (lid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, ''), 'year', coalesce(p_year, ''), 'poster', coalesce(p_poster, '')), uid, coalesce(mail, ''))
      on conflict do nothing;
    else
      delete from gen_list_items where list_id = lid and type = p_type and tmdb_id = p_tmdb_id;
    end if;
    return 'ok';
  end if;
  if length(coalesce(p_list, '')) not between 1 and 40 then raise exception 'nom de liste invalide'; end if;
  insert into gen_shows (user_id, type, tmdb_id, data, lists)
  values (uid, p_type, p_tmdb_id, jsonb_build_object('title', coalesce(p_title, ''), 'year', coalesce(p_year, '')), case when p_on then array[p_list] else '{}' end)
  on conflict (user_id, type, tmdb_id) do update
    set lists = case when p_on then (select array(select distinct unnest(gen_shows.lists || array[p_list])))
                     else array_remove(gen_shows.lists, p_list) end;
  return 'ok';
end $$;

-- ------------------------------------------------------------ synchro du lecteur hors de la maison
-- L'état du lecteur (favoris, reprise, vus… jamais les identifiants IPTV), un par profil.
create table if not exists public.gen_sync (
  user_id    uuid not null references auth.users on delete cascade,
  profile    text not null default '',
  blob       jsonb not null,
  device     text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, profile)
);
alter table public.gen_sync enable row level security;  -- aucune politique : seulement par les fonctions

create or replace function public.gen_iptv_sync_put(p_token uuid, p_profile text, p_device text, p_blob jsonb)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare uid uuid; t timestamptz := now();
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if octet_length(p_blob::text) > 4000000 then raise exception 'synchro trop grosse'; end if;
  if p_blob::text ~* '(password|mot_de_passe)"\s*:\s*"[^"]' then raise exception 'identifiants refusés'; end if;
  insert into gen_sync (user_id, profile, blob, device, updated_at)
  values (uid, left(coalesce(p_profile, ''), 40), p_blob, left(coalesce(p_device, ''), 64), t)
  on conflict (user_id, profile) do update set blob = excluded.blob, device = excluded.device, updated_at = t;
  return t;
end $$;

-- Renvoie l'état s'il est plus récent que p_since (sinon null).
create or replace function public.gen_iptv_sync_get(p_token uuid, p_profile text, p_since timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; r gen_sync;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  select * into r from gen_sync where user_id = uid and profile = coalesce(p_profile, '');
  if r.user_id is null or (p_since is not null and r.updated_at <= p_since) then return null; end if;
  return jsonb_build_object('blob', r.blob, 'device', r.device, 't', r.updated_at);
end $$;

-- ------------------------------------------------------------ un seul bilan de l'année
-- Le lecteur envoie ses chiffres de l'année (heures, chaînes…) et reçoit ceux de Générique (épisodes, films).
create or replace function public.gen_iptv_year(p_token uuid, p_year int, p_stats jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; g jsonb;
begin
  select user_id into uid from gen_settings where sync_token = p_token;
  if uid is null then raise exception 'jeton inconnu'; end if;
  if p_stats is not null and octet_length(p_stats::text) < 50000 then
    update gen_settings set iptv_stats = jsonb_set(iptv_stats, array[p_year::text], p_stats, true) where user_id = uid;
  end if;
  select goals->(p_year::text) into g from gen_settings where user_id = uid;
  return jsonb_build_object(
    'episodes', (select count(*) from gen_episodes where user_id = uid and extract(year from watched_at) = p_year),
    'films', (select count(*) from gen_shows where user_id = uid and type = 'movie' and extract(year from watched_at) = p_year),
    'series', (select count(distinct tmdb_id) from gen_episodes where user_id = uid and extract(year from watched_at) = p_year),
    'top', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select jsonb_build_object('title', s.data->>'title', 'n', count(*)) x
        from gen_episodes e join gen_shows s on s.user_id = e.user_id and s.type = 'tv' and s.tmdb_id = e.tmdb_id
        where e.user_id = uid and extract(year from e.watched_at) = p_year
        group by s.data->>'title' order by count(*) desc limit 5) t),
    'goals', coalesce(g, '{}'::jsonb));
end $$;

-- ------------------------------------------------------------ séries regardées à deux
-- Quand les deux ont choisi la même série l'un pour l'autre, un épisode vu par l'un est vu par l'autre.
create table if not exists public.gen_duo (
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  partner       uuid not null references auth.users on delete cascade,
  tmdb_id       int  not null,
  partner_email text not null default '',
  primary key (user_id, partner, tmdb_id)
);
alter table public.gen_duo add column if not exists owner_email text not null default '';
alter table public.gen_duo enable row level security;
drop policy if exists "mes duos" on public.gen_duo;
drop policy if exists "arreter un duo" on public.gen_duo;
create policy "mes duos" on public.gen_duo for select using (user_id = auth.uid() or partner = auth.uid());
create policy "arreter un duo" on public.gen_duo for delete using (user_id = auth.uid());

create or replace function public.gen_duo_set(p_tmdb_id int, p_email text, p_on boolean)
returns text language plpgsql security definer set search_path = public as $$
declare pid uuid; e text := lower(trim(coalesce(p_email, '')));
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  select id into pid from auth.users where lower(email) = e;
  if pid is null then raise exception 'Aucun compte avec cet email'; end if;
  if pid = auth.uid() then raise exception 'Choisis quelqu''un d''autre'; end if;
  if p_on then
    insert into gen_duo (user_id, partner, tmdb_id, partner_email, owner_email)
    values (auth.uid(), pid, p_tmdb_id, e, lower(coalesce(auth.jwt() ->> 'email', ''))) on conflict do nothing;
    return case when exists (select 1 from gen_duo where user_id = pid and partner = auth.uid() and tmdb_id = p_tmdb_id) then 'ensemble' else 'attente' end;
  end if;
  delete from gen_duo where user_id = auth.uid() and partner = pid and tmdb_id = p_tmdb_id;
  return 'ok';
end $$;

create or replace function public.gen_duo_copy() returns trigger
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  if new.source = 'duo' then return new; end if;
  for d in select g.partner from gen_duo g
           where g.user_id = new.user_id and g.tmdb_id = new.tmdb_id
             and exists (select 1 from gen_duo r where r.user_id = g.partner and r.partner = new.user_id and r.tmdb_id = new.tmdb_id)
  loop
    insert into gen_shows (user_id, type, tmdb_id, data, last_at)
      select d.partner, 'tv', new.tmdb_id, s.data, now() from gen_shows s where s.user_id = new.user_id and s.type = 'tv' and s.tmdb_id = new.tmdb_id
      on conflict (user_id, type, tmdb_id) do update set last_at = now();
    insert into gen_episodes (user_id, tmdb_id, season, episode, watched_at, source)
      values (d.partner, new.tmdb_id, new.season, new.episode, new.watched_at, 'duo')
      on conflict do nothing;
  end loop;
  return new;
end $$;
drop trigger if exists gen_duo_copy on public.gen_episodes;
create trigger gen_duo_copy after insert on public.gen_episodes for each row execute function public.gen_duo_copy();

-- ------------------------------------------------------------ notes des proches
-- Notes et avis des gens avec qui je partage une liste (s'ils l'acceptent : share_ratings).
create or replace function public.gen_friends_ratings(p_type text, p_tmdb_id int)
returns jsonb language sql stable security definer set search_path = public as $$
  with friends as (
    select m.user_id from gen_list_members m where public.gen_is_member(m.list_id)
    union select l.owner from gen_lists l where public.gen_is_member(l.id))
  select coalesce(jsonb_agg(jsonb_build_object(
      'name', coalesce(nullif(st.display_name, ''), split_part(u.email, '@', 1)),
      'rating', s.rating, 'note', s.note, 'watched', s.watched_at is not null)), '[]'::jsonb)
  from gen_shows s
  join friends f on f.user_id = s.user_id
  join auth.users u on u.id = s.user_id
  left join gen_settings st on st.user_id = s.user_id
  where s.type = p_type and s.tmdb_id = p_tmdb_id and s.user_id <> auth.uid()
    and coalesce(st.share_ratings, true) and (s.rating > 0 or s.note <> '');
$$;

-- ------------------------------------------------------------ clé TMDB partagée
-- Celui qui a une clé TMDB la partage : ceux qui n'en ont pas passent par la fonction gen-tmdb.
create or replace function public.gen_tmdb_share(p_on boolean)
returns text language plpgsql security definer set search_path = public as $$
declare k text; sid uuid;
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  select id into sid from vault.secrets where name = 'gen_tmdb_key';
  if not p_on then
    if sid is not null then delete from vault.secrets where id = sid; end if;
    return 'ok';
  end if;
  select tmdb_key into k from gen_settings where user_id = auth.uid();
  if coalesce(k, '') = '' then raise exception 'Ajoute d''abord ta clé TMDB'; end if;
  if sid is null then perform vault.create_secret(k, 'gen_tmdb_key'); else perform vault.update_secret(sid, k); end if;
  return 'ok';
end $$;

create or replace function public.gen_tmdb_shared() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.secrets where name = 'gen_tmdb_key');
$$;

-- ------------------------------------------------------------ calendrier (iCal)
create or replace function public.gen_ical_reset() returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid := gen_random_uuid();
begin
  update gen_settings set ical_token = t where user_id = auth.uid();
  return t;
end $$;

-- ------------------------------------------------------------ droits
revoke all on function public.gen_iptv_poll(uuid, text, text, text, text, jsonb) from public;
revoke all on function public.gen_iptv_cmd_done(uuid, bigint, text) from public;
revoke all on function public.gen_iptv_event(uuid, text, text, text) from public;
revoke all on function public.gen_iptv_report(uuid, text, text, boolean, text) from public;
revoke all on function public.gen_iptv_rate_ep(uuid, int, int, int, int, text) from public;
revoke all on function public.gen_iptv_add(uuid, text, int, text, text) from public;
revoke all on function public.gen_iptv_note(uuid, text, int, text, text) from public;
revoke all on function public.gen_iptv_state(uuid) from public;
revoke all on function public.gen_iptv_list(uuid, text, text, int, boolean, text, text, text) from public;
revoke all on function public.gen_iptv_sync_put(uuid, text, text, jsonb) from public;
revoke all on function public.gen_iptv_sync_get(uuid, text, timestamptz) from public;
revoke all on function public.gen_iptv_year(uuid, int, jsonb) from public;
grant execute on function public.gen_iptv_poll(uuid, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.gen_iptv_cmd_done(uuid, bigint, text) to anon, authenticated;
grant execute on function public.gen_iptv_event(uuid, text, text, text) to anon, authenticated;
grant execute on function public.gen_iptv_report(uuid, text, text, boolean, text) to anon, authenticated;
grant execute on function public.gen_iptv_rate_ep(uuid, int, int, int, int, text) to anon, authenticated;
grant execute on function public.gen_iptv_add(uuid, text, int, text, text) to anon, authenticated;
grant execute on function public.gen_iptv_note(uuid, text, int, text, text) to anon, authenticated;
grant execute on function public.gen_iptv_state(uuid) to anon, authenticated;
grant execute on function public.gen_iptv_list(uuid, text, text, int, boolean, text, text, text) to anon, authenticated;
grant execute on function public.gen_iptv_sync_put(uuid, text, text, jsonb) to anon, authenticated;
grant execute on function public.gen_iptv_sync_get(uuid, text, timestamptz) to anon, authenticated;
grant execute on function public.gen_iptv_year(uuid, int, jsonb) to anon, authenticated;

revoke all on function public.gen_duo_set(int, text, boolean) from public, anon;
revoke all on function public.gen_friends_ratings(text, int) from public, anon;
revoke all on function public.gen_tmdb_share(boolean) from public, anon;
revoke all on function public.gen_tmdb_shared() from public, anon;
revoke all on function public.gen_ical_reset() from public, anon;
revoke all on function public.gen_duo_copy() from public, anon, authenticated;
grant execute on function public.gen_duo_set(int, text, boolean) to authenticated;
grant execute on function public.gen_friends_ratings(text, int) to authenticated;
grant execute on function public.gen_tmdb_share(boolean) to authenticated;
grant execute on function public.gen_tmdb_shared() to authenticated;
grant execute on function public.gen_ical_reset() to authenticated;

-- Invitations par lien (fonction gen-invite) : 10 par jour et par personne.
create table if not exists public.gen_invites (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  email      text not null,
  created_at timestamptz not null default now()
);
alter table public.gen_invites enable row level security;
drop policy if exists "mes invitations" on public.gen_invites;
create policy "mes invitations" on public.gen_invites for select using (user_id = auth.uid());
