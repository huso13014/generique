// Générique : TMDB pour ceux qui n'ont pas de clé. Un utilisateur connecté demande un chemin TMDB
// (GET ?p=/tv/1396&language=fr-FR…) ; la fonction ajoute la clé partagée (gen_tmdb_share) et renvoie la réponse.
// Seulement des lectures (GET) sur l'API v3, réponses gardées 6 h par le navigateur.
// Déployer : supabase functions deploy gen-tmdb
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function keyFromEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try { const v = JSON.parse(raw) as Record<string, string>; return v.default ?? Object.values(v)[0] ?? null; } catch { return null; }
}

let cached: { key: string; at: number } | null = null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const err = (m: string, s: number) => new Response(JSON.stringify({ error: m }), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method !== "GET") return err("lecture seulement", 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? keyFromEnv("SUPABASE_SECRET_KEYS");
  if (!sk) return err("configuration", 500);
  const db = createClient(url, sk, { auth: { persistSession: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return err("non autorisé", 401);

  if (!cached || Date.now() - cached.at > 10 * 60e3) {
    const k = (await db.rpc("gen_secret", { p_name: "gen_tmdb_key" })).data as string | null;
    if (!k) return err("Aucune clé TMDB partagée", 404);
    cached = { key: k, at: Date.now() };
  }

  const u = new URL(req.url);
  const path = u.searchParams.get("p") ?? "";
  if (!/^\/[a-z0-9_/,.-]+$/i.test(path) || path.includes("..")) return err("chemin invalide", 400);
  const t = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of u.searchParams) if (k !== "p" && k !== "api_key") t.searchParams.set(k, v);
  const h: Record<string, string> = {};
  if (cached.key.startsWith("eyJ")) h.Authorization = "Bearer " + cached.key; else t.searchParams.set("api_key", cached.key);
  const r = await fetch(t, { headers: h });
  return new Response(await r.text(), {
    status: r.status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, max-age=21600" },
  });
});
