# Générique — mise en ligne

Trois comptes gratuits à créer une seule fois (~20 minutes) : TMDB (affiches et épisodes), Supabase (ta liste synchronisée), Netlify (héberger l'app).

## 1. Clé TMDB
1. Crée un compte sur https://www.themoviedb.org/signup
2. Va dans **Paramètres › API** (https://www.themoviedb.org/settings/api) et demande une clé « Developer » (usage personnel).
3. Garde la **clé API** ou le **jeton d'accès en lecture** : tu la colleras dans l'app (Profil › Clé TMDB), une seule fois.

## 2. Base de données Supabase (synchronisation PC / iPhone / tablette)
1. Crée un compte sur https://supabase.com puis **New project** (région Europe, n'importe quel mot de passe).
2. Menu **SQL Editor › New query** : colle tout le contenu de `supabase.sql`, puis **Run**.
3. Menu **Project Settings › API** : copie **Project URL** et la clé **anon public**.
4. Ouvre `config.js` et colle-les entre les guillemets :
   ```js
   supabaseUrl: 'https://xxxx.supabase.co',
   supabaseAnonKey: 'eyJ…',
   ```
5. (Conseillé) **Authentication › Sign In / Providers › Email** : décoche « Confirm email » pour ne pas avoir à cliquer un lien à l'inscription. Sinon, après « Créer un compte », ouvre le mail de confirmation puis reviens te connecter.

Sans Supabase (config.js vide), l'app marche quand même, mais la liste reste sur l'appareil.

## 3. Mettre l'app en ligne (Netlify)
1. Va sur https://app.netlify.com/drop et crée un compte.
2. Glisse **le dossier `generique` entier** dans la page. Netlify te donne une adresse du type `https://nom-au-hasard.netlify.app` (renommable dans Site settings).
3. Pour une mise à jour plus tard : onglet **Deploys** du site › glisse à nouveau le dossier.

## 4. Installer sur tes appareils
- **iPhone / iPad** : ouvre l'adresse dans **Safari** › bouton Partager › **Sur l'écran d'accueil**. L'app s'ouvre ensuite en plein écran comme une vraie app.
- **PC** : dans Chrome ou Edge, icône « Installer » dans la barre d'adresse (ou simplement un favori).
- Connecte-toi avec le même email partout : ta liste est la même sur tous les appareils (rafraîchie quand tu reviens sur l'app).

## 5. Récupérer ton historique TV Time
1. Dans TV Time : Profil › Paramètres › demande de tes données personnelles (ou via le formulaire RGPD de TV Time). Tu reçois un ZIP par mail.
2. Décompresse-le et, dans Générique › Profil › **Importer**, choisis le fichier CSV des épisodes vus (souvent `seen_episode.csv` ou `tracking-prod-records…csv`). Tu peux en sélectionner plusieurs.
3. L'app retrouve chaque série sur TMDB et te liste à la fin celles qu'elle n'a pas trouvées (à ajouter à la main).

Si l'import dit « aucune colonne reconnue », envoie-moi la première ligne du fichier (les noms de colonnes) et j'adapterai.

## Lien avec le lecteur IPTV
Profil › **Lecteur IPTV** affiche l'adresse, la clé publique et un jeton personnel. Le lecteur pourra appeler :

```
POST {Adresse}/rest/v1/rpc/gen_iptv_mark_watched
apikey: {Clé publique}
Authorization: Bearer {Clé publique}
Content-Type: application/json

{"p_token":"{Jeton}","p_type":"tv","p_tmdb_id":95396,"p_season":2,"p_episode":4,"p_title":"Severance"}
```
(`"p_type":"movie"` sans saison ni épisode pour un film).

Dans le lecteur IPTV : Réglages › Services › **Suivi des séries (Générique)**, colle les trois valeurs puis « Enregistrer et tester ». Chaque épisode ou film fini (93 % vu, ou moins de 30 s restantes) est alors coché ; sans réseau, l'envoi est gardé et renvoyé plus tard.

### Dans l'autre sens (v3, `gen-v3.sql`)
Le lecteur lit aussi ta liste toutes les 30 minutes (fonction `gen_iptv_state`) :
- il dit à Générique quels titres de ta liste sont dans le catalogue de ton fournisseur (`gen_iptv_set_avail`) : badge **IPTV** sur les affiches, filtre « Sur mon IPTV » dans Ma liste ;
- les films et épisodes cochés dans Générique apparaissent vus dans le lecteur (les épisodes quand tu ouvres la fiche de la série) ;
- l'accueil du lecteur affiche la rangée **À voir dans Générique** (tes séries en cours trouvées dans le catalogue).

### Revoir (v4, `gen-v4.sql`)
À exécuter une fois dans **SQL Editor** (après `gen-v3.sql`), **avant** de remettre l'app en ligne.
- Film vu : bouton **Revu aujourd’hui** ; la fiche affiche « vu 3 fois ».
- Série terminée ou à jour : bouton **Revoir**. Le rond vert de l'accueil et « Revu S01E04 » avancent dans le revisionnage sans toucher au suivi de la première fois ; le dernier épisode revu compte une fois de plus. Filtre **Revisionnage** dans Ma liste.
- Depuis le lecteur IPTV : un film déjà vu (il y a plus de 3 h) fini de nouveau compte une fois de plus ; pendant un revisionnage commencé dans Générique, les épisodes finis dans le lecteur comptent comme revus.
- Tant que `gen-v4.sql` n'a pas été exécuté, ces boutons restent cachés.

## Notifications « nouvel épisode »
Profil › Notifications › **Activer sur cet appareil** (sur iPhone/iPad : seulement depuis l'app ajoutée à l'écran d'accueil). Supabase vérifie les sorties (épisodes, et pour les films « à voir » : sortie au cinéma ou en VOD le jour même, arrivée sur une de tes plateformes) à 8 h, 13 h, 18 h et 22 h (heure de Paris) via la fonction `gen-notify` et la tâche `pg_cron` « gen-notify » (`gen-cron.sql`). Les clés de notification sont dans le coffre-fort Supabase (Vault : `gen_vapid_public`, `gen_vapid_private`, `gen_cron_cle`).

## Listes partagées
Ma liste › **Partagées** : crée une liste, puis invite quelqu'un par son email. Les inscriptions étant fermées sur le projet, crée d'abord son compte dans Supabase › Authentication › Users › **Add user**.

## Ce qui n'est pas possible
- Les dates et épisodes viennent de TMDB : s'ils manquent pour une série très récente, c'est que TMDB ne les a pas encore.

## Version 5 (lien avec le lecteur IPTV, invitations, agenda)

1. Supabase › SQL Editor : exécuter `gen-v5.sql` (sans danger si relancé).
2. Déployer les nouvelles fonctions (et redéployer `gen-notify`) :
   - `supabase functions deploy gen-notify`
   - `supabase functions deploy gen-invite`
   - `supabase functions deploy gen-tmdb`
   - `supabase functions deploy gen-ical --no-verify-jwt` (l'agenda est lu sans connexion, avec l'adresse secrète)
3. Clé TMDB partagée (facultatif) : dans Profil, coche « Partager ma clé avec les proches que j'invite ». Elle est rangée dans le coffre (vault) sous le nom `gen_tmdb_key` ; les proches passent par la fonction `gen-tmdb` sans jamais la voir.
4. Les notifications d'évènements (enregistrement raté, disque plein…) et le résumé du dimanche passent par `gen-notify` : la tâche planifiée de `gen-cron.sql` doit déjà tourner.

Nouveautés : écrans du lecteur IPTV (« Regarder sur la TV », reprise, enregistrer à distance, temps d'écran des enfants, rapports d'erreur), inviter un proche par lien, regarder une série à deux, notes de tes proches, tableau des notes des épisodes, sans spoiler, « Précédemment », « à ce rythme », filtres de Ma liste, défis de l'année, bilan en image, agenda (iCal), imports Letterboxd / IMDb / Trakt, partage depuis une autre appli, changements gardés hors connexion. Tests : `node --test tests/lib.test.mjs`.
