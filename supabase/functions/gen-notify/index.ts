// Générique : notifications « nouvel épisode », sorties de films, statut des séries (annulée, terminée, nouvelle
// saison), résumé du dimanche, et messages du lecteur IPTV (enregistrement raté, disque plein, match…).
// Appelée par pg_cron (en-tête x-gen-cle) pour tout le monde, par gen_iptv_event ({event: id}, même clé), ou par
// l'app avec {test:true} pour l'utilisateur connecté.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-gen-cle",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: cors });
const pad = (n: number) => String(n).padStart(2, "0");
const paris = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

function keyFromEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try { const v = JSON.parse(raw) as Record<string, string>; return v.default ?? Object.values(v)[0] ?? null; } catch { return null; }
}

type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string };
type Ep = { season_number: number; episode_number: number; air_date?: string; name?: string };

async function tmdb(key: string, path: string): Promise<Record<string, unknown> | null> {
  const u = new URL("https://api.themoviedb.org/3" + path);
  u.searchParams.set("language", "fr-FR");
  const h: Record<string, string> = {};
  if (key.startsWith("eyJ")) h.Authorization = "Bearer " + key; else u.searchParams.set("api_key", key);
  const r = await fetch(u, { headers: h });
  return r.ok ? await r.json() : null;
}

type Db = ReturnType<typeof createClient>;
type FilmNews = { title: string; body: string; tag: string };

// gen_notified sert aussi aux films : saison -1 = sortie (épisode 3 cinéma, 4 VOD), -2 = plateforme (épisode = id),
// -9 = plateformes déjà relevées au premier passage (pas de notification pour ce qui était déjà dispo).
async function movieNews(db: Db, uid: string, key: string, mine: number[], today: string): Promise<FilmNews[]> {
  const { data: movies } = await db.from("gen_shows").select("tmdb_id,data").eq("user_id", uid).eq("type", "movie").is("watched_at", null);
  if (!movies?.length) return [];
  const { data: done } = await db.from("gen_notified").select("tmdb_id,season,episode").eq("user_id", uid).lt("season", 0);
  const seen = new Set((done ?? []).map((d) => `${d.tmdb_id}:${d.season}:${d.episode}`));
  const out: FilmNews[] = [], rows: { user_id: string; tmdb_id: number; season: number; episode: number }[] = [];
  const mark = (id: number, s: number, e: number) => { seen.add(`${id}:${s}:${e}`); rows.push({ user_id: uid, tmdb_id: id, season: s, episode: e }); };
  for (const m of movies) {
    const id = m.tmdb_id as number;
    const j = await tmdb(key, `/movie/${id}?append_to_response=release_dates,watch/providers`);
    if (!j) continue;
    const title = String(j.title ?? (m.data as Record<string, unknown>)?.title ?? "");
    const fr = ((j.release_dates as { results?: { iso_3166_1: string; release_dates: { type: number; release_date: string }[] }[] })?.results ?? [])
      .find((r) => r.iso_3166_1 === "FR")?.release_dates ?? [];
    for (const [type, txt] of [[3, "sort au cinéma aujourd’hui"], [4, "sort en VOD aujourd’hui"]] as [number, string][]) {
      if (fr.some((r) => r.type === type && (r.release_date ?? "").slice(0, 10) === today) && !seen.has(`${id}:-1:${type}`)) {
        mark(id, -1, type); out.push({ title, body: `Le film ${txt}`, tag: `gen-m${id}-${type}` });
      }
    }
    const w = (j["watch/providers"] as { results?: Record<string, { flatrate?: { provider_id: number; provider_name: string }[] }> })?.results?.FR;
    const flat = w?.flatrate ?? [];
    if (!seen.has(`${id}:-9:0`)) { // premier passage : on relève sans prévenir
      mark(id, -9, 0); for (const p of flat) mark(id, -2, p.provider_id); continue;
    }
    for (const p of flat) {
      if (seen.has(`${id}:-2:${p.provider_id}`)) continue;
      mark(id, -2, p.provider_id);
      if (!mine.length || mine.includes(p.provider_id)) out.push({ title, body: `Maintenant disponible sur ${p.provider_name}`, tag: `gen-m${id}-p${p.provider_id}` });
    }
  }
  if (rows.length) await db.from("gen_notified").upsert(rows);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? keyFromEnv("SUPABASE_SECRET_KEYS");
  if (!sk) return json({ error: "configuration" }, 500);
  const db = createClient(url, sk, { auth: { persistSession: false } });
  const secret = async (n: string) => ((await db.rpc("gen_secret", { p_name: n })).data as string | null) ?? null;

  // Qui appelle ?
  let onlyUser: string | null = null, test = false;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const cle = await secret("gen_cron_cle");
  const cron = !!(cle && req.headers.get("x-gen-cle") === cle);
  if (!cron) {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = await db.auth.getUser(token);
    if (!data?.user) return json({ error: "non autorisé" }, 401);
    onlyUser = data.user.id;
    test = !!body?.test;
  }

  const pub = await secret("gen_vapid_public"), priv = await secret("gen_vapid_private");
  if (!pub || !priv) return json({ error: "clés de notification absentes" }, 500);
  webpush.setVapidDetails("mailto:generique@users.noreply.github.com", pub, priv);

  let q = db.from("gen_push").select("*");
  if (onlyUser) q = q.eq("user_id", onlyUser);
  const { data: subs } = await q;
  const byUser = new Map<string, Sub[]>();
  for (const s of (subs ?? []) as Sub[]) (byUser.get(s.user_id) ?? byUser.set(s.user_id, []).get(s.user_id)!).push(s);

  let sent = 0, gone = 0;
  const send = async (list: Sub[], payload: Record<string, unknown>) => {
    for (const s of list) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 24 * 3600 }); sent++; }
      catch (e) { const c = (e as { statusCode?: number }).statusCode; if (c === 404 || c === 410) { gone++; await db.from("gen_push").delete().eq("endpoint", s.endpoint); } }
    }
  };

  if (test) {
    await send(byUser.get(onlyUser!) ?? [], { title: "Générique", body: "Les notifications marchent sur cet appareil.", url: "./#a-voir", tag: "gen-test" });
    return json({ ok: true, sent, devices: (byUser.get(onlyUser!) ?? []).length });
  }

  // Message du lecteur IPTV (gen_iptv_event) : envoyé tout de suite, une seule fois.
  if (cron && typeof body.event === "number") {
    const { data: ev } = await db.from("gen_events").select("*").eq("id", body.event).is("sent_at", null).maybeSingle();
    if (!ev) return json({ ok: true, sent: 0 });
    await send(byUser.get(ev.user_id as string) ?? [], { title: ev.title, body: ev.body, url: "./#profil", tag: `gen-ev-${ev.kind}-${ev.id}` });
    await db.from("gen_events").update({ sent_at: new Date().toISOString() }).eq("id", ev.id);
    return json({ ok: true, sent });
  }

  // Dimanche en fin d'après-midi (heure de Paris) : le résumé de la semaine.
  const parisParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", hour12: false })
    .formatToParts(new Date()).map((p) => [p.type, p.value]));
  const sundayEvening = parisParts.weekday === "Sun" && Number(parisParts.hour) >= 17;
  const dayCode = Number(paris(new Date()).replaceAll("-", ""));

  const today = paris(new Date()), yesterday = paris(new Date(Date.now() - 864e5));
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  for (const [uid, list] of byUser) {
    const { data: st } = await db.from("gen_settings").select("*").eq("user_id", uid).maybeSingle();
    if (!st?.tmdb_key) continue;
    const statusOn = st.status_alerts !== false;
    const upcoming: { title: string; date: string }[] = [];
    const statusNews: { title: string; body: string; tag: string; row: { user_id: string; tmdb_id: number; season: number; episode: number } }[] = [];
    const { data: shows } = await db.from("gen_shows").select("tmdb_id,data").eq("user_id", uid).eq("type", "tv").eq("dropped", false);
    const { data: done } = await db.from("gen_notified").select("tmdb_id,season,episode").eq("user_id", uid).gte("sent_at", since);
    const doneSet = new Set((done ?? []).map((d) => `${d.tmdb_id}:${d.season}:${d.episode}`));
    // statuts deja annonces : gardes sans limite de date
    const { data: stDone } = await db.from("gen_notified").select("tmdb_id,season,episode").eq("user_id", uid).in("season", [-3, -4]);
    for (const d of stDone ?? []) doneSet.add(`${d.tmdb_id}:${d.season}:${d.episode}`);
    const news: { id: number; title: string; s: number; e: number; name: string; today: boolean }[] = [];
    for (const sh of shows ?? []) {
      const d = (sh.data ?? {}) as Record<string, unknown>;
      if (d.status === "Ended" || d.status === "Canceled") continue;
      const j = await tmdb(st.tmdb_key, `/tv/${sh.tmdb_id}`);
      if (!j) continue;
      const showTitle = String(j.name ?? d.title ?? "");
      const nxt = j.next_episode_to_air as Ep | null;
      if (nxt?.air_date && nxt.air_date >= today && nxt.air_date <= paris(new Date(Date.now() + 7 * 864e5))) upcoming.push({ title: showTitle, date: nxt.air_date });
      // statut : annulée / terminée (saison -3), nouvelle saison annoncée (saison -4, épisode = numéro de saison)
      if (statusOn) {
        const st2 = String(j.status ?? "");
        const code = st2 === "Canceled" ? 1 : st2 === "Ended" ? 2 : 0;
        if (code && d.status && d.status !== st2 && !doneSet.has(`${sh.tmdb_id}:-3:${code}`)) {
          doneSet.add(`${sh.tmdb_id}:-3:${code}`);
          statusNews.push({ title: showTitle, body: code === 1 ? "La série est annulée" : "La série est terminée", tag: `gen-st-${sh.tmdb_id}`,
            row: { user_id: uid, tmdb_id: sh.tmdb_id, season: -3, episode: code } });
        }
        if (nxt?.air_date && nxt.episode_number === 1 && nxt.season_number > 1 && !doneSet.has(`${sh.tmdb_id}:-4:${nxt.season_number}`)) {
          doneSet.add(`${sh.tmdb_id}:-4:${nxt.season_number}`);
          const when = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(new Date(nxt.air_date + "T12:00:00Z"));
          statusNews.push({ title: showTitle, body: `La saison ${nxt.season_number} arrive le ${when}`, tag: `gen-ns-${sh.tmdb_id}-${nxt.season_number}`,
            row: { user_id: uid, tmdb_id: sh.tmdb_id, season: -4, episode: nxt.season_number } });
        }
      }
      for (const ep of [j.last_episode_to_air, j.next_episode_to_air] as (Ep | null)[]) {
        if (!ep?.air_date || (ep.air_date !== today && ep.air_date !== yesterday)) continue;
        const k = `${sh.tmdb_id}:${ep.season_number}:${ep.episode_number}`;
        if (doneSet.has(k)) continue;
        const { count } = await db.from("gen_episodes").select("tmdb_id", { count: "exact", head: true })
          .eq("user_id", uid).eq("tmdb_id", sh.tmdb_id).eq("season", ep.season_number).eq("episode", ep.episode_number);
        if (count) continue;
        doneSet.add(k);
        news.push({ id: sh.tmdb_id, title: String(j.name ?? d.title ?? ""), s: ep.season_number, e: ep.episode_number, name: ep.name ?? "", today: ep.air_date === today });
      }
    }
    // Films « à voir » : sortie au cinéma ou en VOD aujourd'hui, arrivée sur une de mes plateformes
    for (const s of statusNews) await send(list, { title: s.title, body: s.body, url: "./#a-voir", tag: s.tag });
    if (statusNews.length) await db.from("gen_notified").upsert(statusNews.map((s) => s.row));

    // résumé du dimanche (une fois par semaine, saison -5)
    if (sundayEvening && st.digest !== false) {
      const { count: sent5 } = await db.from("gen_notified").select("tmdb_id", { count: "exact", head: true }).eq("user_id", uid).eq("season", -5).eq("episode", dayCode);
      if (!sent5) {
        const week = new Date(Date.now() - 7 * 864e5).toISOString();
        const { count: eps } = await db.from("gen_episodes").select("tmdb_id", { count: "exact", head: true }).eq("user_id", uid).gte("watched_at", week);
        const { count: mv } = await db.from("gen_shows").select("tmdb_id", { count: "exact", head: true }).eq("user_id", uid).eq("type", "movie").gte("watched_at", week);
        const day = (iso: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short" }).format(new Date(iso + "T12:00:00Z"));
        const next = upcoming.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4).map((u) => `${u.title} (${day(u.date)})`).join(", ");
        const parts = [`Cette semaine : ${eps ?? 0} épisode${(eps ?? 0) > 1 ? "s" : ""}${mv ? ` et ${mv} film${mv > 1 ? "s" : ""}` : ""}.`];
        if (next) parts.push(`À venir : ${next}.`);
        await send(list, { title: "Ta semaine dans Générique", body: parts.join(" "), url: "./#profil", tag: "gen-dimanche" });
        await db.from("gen_notified").upsert([{ user_id: uid, tmdb_id: 0, season: -5, episode: dayCode }]);
      }
    }

    const films = await movieNews(db, uid, st.tmdb_key, (st.providers ?? []) as number[], today);
    if (films.length > 3) {
      await send(list, { title: `${films.length} films de ta liste`, body: films.map((f) => f.title).join(", "), url: "./#a-voir", tag: "gen-films" });
    } else for (const f of films) await send(list, { title: f.title, body: f.body, url: "./#a-voir", tag: f.tag });

    if (!news.length) continue;
    if (news.length > 3) {
      await send(list, { title: `${news.length} nouveaux épisodes`, body: news.map((n) => n.title).join(", "), url: "./#a-voir", tag: "gen-many" });
    } else {
      for (const n of news) {
        await send(list, {
          title: n.title,
          body: `S${pad(n.s)}E${pad(n.e)}${n.name ? " · " + n.name : ""} ${n.today ? "sort aujourd’hui" : "est disponible"}`,
          url: "./#a-voir", tag: `gen-${n.id}-${n.s}-${n.e}`,
        });
      }
    }
    await db.from("gen_notified").upsert(news.map((n) => ({ user_id: uid, tmdb_id: n.id, season: n.s, episode: n.e })));
  }
  return json({ ok: true, sent, gone });
});
