// Colle ici les deux valeurs de ton projet Supabase (Project Settings > API).
// Laisse vide pour utiliser l'app sans compte : la liste reste alors sur l'appareil.
// La clé "anon public" est faite pour être visible dans une app web : la sécurité vient des règles de supabase.sql.
export const CONFIG = {
  supabaseUrl: 'https://djctnlnyhswmrjalggru.supabase.co',      // ex. 'https://abcdefgh.supabase.co'
  supabaseAnonKey: 'sb_publishable_KHHOgLLu1NQyEm4ucFg6WQ_mqy_tiIO',  // ex. 'eyJhbGciOiJIUzI1NiIs…'
  vapidPublicKey: 'BOErWhotM9nh5OGIcO1E8shFJcXQEGfeLgoFfW8MUGrqi8Tmy-_JFD0vGUj5zDCvp-NkEGXK4ml7Pi27AwfymGE',  // clé publique des notifications (la clé privée reste dans Supabase)
};
