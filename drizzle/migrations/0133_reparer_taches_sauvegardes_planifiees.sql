CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DO $jobs$
DECLARE
  v_token text;
  v_base constant text := 'https://project--a02a1c3e-8d53-45c8-a47f-0d8cbb0e64fa.lovable.app';
BEGIN
  SELECT token INTO v_token FROM public.backup_cron_config WHERE id = 1;
  IF NULLIF(v_token, '') IS NULL THEN
    RAISE EXCEPTION 'Le secret unique des sauvegardes planifiées est absent';
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'erp-global-backup-3h') THEN
    PERFORM cron.unschedule('erp-global-backup-3h');
  END IF;
  PERFORM cron.schedule(
    'erp-global-backup-3h',
    '0 */3 * * *',
    format(
      $cmd$SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-secret', %L),
        body := '{}'::jsonb
      );$cmd$,
      v_base || '/api/public/backup/cron',
      v_token
    )
  );

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'backup-run-schedules-hourly') THEN
    PERFORM cron.unschedule('backup-run-schedules-hourly');
  END IF;
  PERFORM cron.schedule(
    'backup-run-schedules-hourly',
    '5 * * * *',
    format(
      $cmd$SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-secret', %L),
        body := '{}'::jsonb
      );$cmd$,
      v_base || '/api/public/hooks/run-schedules',
      v_token
    )
  );
END
$jobs$;