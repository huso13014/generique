// Générique : inviter un proche par un lien (les inscriptions restent fermées).
// L'utilisateur connecté donne un email ; la fonction crée le compte invité et renvoie un lien de connexion à lui
// envoyer (SMS, WhatsApp…). 10 invitations par jour et par personne.
// Déployer : supabase functions deploy gen-invite
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: cors });

function keyFromEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try { const v = JSON.parse(raw) as Record<string, string>; return v.default ?? Object.values(v)[0] ?? null; } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? keyFromEnv("SUPABASE_SECRET_KEYS");
  if (!sk) return json({ error: "configuration" }, 500);
  const db = createClient(url, sk, { auth: { persistSession: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return json({ error: "Connecte-toi d'abord." }, 401);

  const body = (await req.json().catch(() => ({}))) as { email?: string; redirect?: string };
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Adresse email invalide." }, 400);
  const redirect = /^https:\/\/[^\s]+$/.test(String(body.redirect ?? "")) ? String(body.redirect) : undefined;

  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await db.from("gen_invites").select("id", { count: "exact", head: true }).eq("user_id", who.user.id).gte("created_at", since);
  if ((count ?? 0) >= 10) return json({ error: "10 invitations par jour au maximum." }, 429);

  // compte deja la : lien de connexion ; sinon : invitation (le compte est cree)
  let link = await db.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: redirect } });
  if (link.error) link = await db.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo: redirect } });
  if (link.error || !link.data?.properties?.action_link) return json({ error: link.error?.message ?? "Lien impossible à créer." }, 400);

  await db.from("gen_invites").insert({ user_id: who.user.id, email });
  return json({ ok: true, link: link.data.properties.action_link });
});
