-- Vérifie les sorties d'épisodes 4 fois par jour et envoie les notifications (fonction gen-notify).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'gen-notify';
select cron.schedule(
  'gen-notify',
  '0 7,12,17,21 * * *',
  $job$
  select net.http_post(
    url := 'https://djctnlnyhswmrjalggru.supabase.co/functions/v1/gen-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-gen-cle', (select decrypted_secret from vault.decrypted_secrets where name = 'gen_cron_cle' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
