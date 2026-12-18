// Générique : calendrier (iCal) des sorties de mes séries et de mes films « à voir », à ajouter dans Google Agenda,
// Outlook ou le calendrier du téléphone (abonnement par adresse). L'adresse contient un jeton secret propre à chacun
// (gen_settings.ical_token, changeable dans Profil).
// Déployer SANS vérification de connexion (les agendas n'envoient pas d'en-tête) :
//   supabase functions deploy gen-ical --no-verify-jwt
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function keyFromEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try { const v = JSON.parse(raw) as Record<string, string>; return v.default ?? Object.values(v)[0] ?? null; } catch { return null; }
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const day = (iso: string) => iso.slice(0, 10).replaceAll("-", "");
const pad = (n: number) => String(n).padStart(2, "0");

async function tmdb(key: string, path: string): Promise<Record<string, unknown> | null> {
  const u = new URL("https://api.themoviedb.org/3" + path);
  u.searchParams.set("language", "fr-FR");
  const h: Record<string, string> = {};
  if (key.startsWith("eyJ")) h.Authorization = "Bearer " + key; else u.searchParams.set("api_key", key);
  const r = await fetch(u, { headers: h });
  return r.ok ? await r.json() : null;
}

Deno.serve(async (req) => {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(t)) return new Response("jeton manquant", { status: 400 });
  const url = Deno.env.get("SUPABASE_URL")!;
  const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? keyFromEnv("SUPABASE_SECRET_KEYS");
  if (!sk) return new Response("configuration", { status: 500 });
  const db = createClient(url, sk, { auth: { persistSession: false } });
  const { data: st } = await db.from("gen_settings").select("user_id,tmdb_key").eq("ical_token", t).maybeSingle();
  if (!st) return new Response("inconnu", { status: 404 });
  const key = st.tmdb_key || ((await db.rpc("gen_secret", { p_name: "gen_tmdb_key" })).data as string | null) || "";
  if (!key) return new Response("clé TMDB absente", { status: 404 });

  const { data: shows } = await db.from("gen_shows").select("type,tmdb_id,data,watched_at,dropped").eq("user_id", st.user_id).eq("dropped", false);
  const today = new Date().toISOString().slice(0, 10);
  const events: string[] = [];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const add = (uid: string, date: string, title: string, desc: string) => {
    const end = new Date(date + "T12:00:00Z");
    end.setUTCDate(end.getUTCDate() + 1);
    events.push(["BEGIN:VEVENT", `UID:${uid}@generique`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(date)}`,
      `DTEND;VALUE=DATE:${day(end.toISOString())}`, `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(desc)}`, "TRANSP:TRANSPARENT", "END:VEVENT"].join("\r\n"));
  };

  const list = (shows ?? []).filter((s) => s.type === "tv" || !s.watched_at).slice(0, 120);
  // 6 demandes TMDB a la fois
  for (let i = 0; i < list.length; i += 6) {
    await Promise.all(list.slice(i, i + 6).map(async (s) => {
      const d = (s.data ?? {}) as Record<string, unknown>;
      if (s.type === "tv") {
        if (d.status === "Ended" || d.status === "Canceled") return;
        const j = await tmdb(key, `/tv/${s.tmdb_id}`);
        const n = j?.next_episode_to_air as { air_date?: string; season_number: number; episode_number: number; name?: string } | null;
        if (n?.air_date && n.air_date >= today) {
          add(`tv${s.tmdb_id}s${n.season_number}e${n.episode_number}`, n.air_date, `${j?.name ?? d.title} S${pad(n.season_number)}E${pad(n.episode_number)}`, n.name ?? "");
        }
      } else {
        const j = await tmdb(key, `/movie/${s.tmdb_id}?append_to_response=release_dates`);
        const fr = ((j?.release_dates as { results?: { iso_3166_1: string; release_dates: { type: number; release_date: string }[] }[] })?.results ?? [])
          .find((r) => r.iso_3166_1 === "FR")?.release_dates ?? [];
        for (const r of fr) {
          const date = (r.release_date ?? "").slice(0, 10);
          if (date < today || (r.type !== 3 && r.type !== 4)) continue;
          add(`mv${s.tmdb_id}t${r.type}`, date, `${j?.title ?? d.title} ${r.type === 3 ? "au cinéma" : "en VOD"}`, "");
        }
      }
    }));
  }

  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Generique//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Générique", "X-PUBLISHED-TTL:PT6H", ...events, "END:VCALENDAR"].join("\r\n");
  return new Response(body, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "max-age=10800" } });
});
