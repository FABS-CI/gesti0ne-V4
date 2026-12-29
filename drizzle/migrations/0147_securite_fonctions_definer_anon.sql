-- 0147_securite_fonctions_definer_anon
-- Complète 0146 (ex-0141 puis 0144) : 0146 ne traitait que les 7 fonctions signalées par le contrôle du 30/11.
-- Toute fonction SECURITY DEFINER du schéma public s'exécute avec les droits de son
-- propriétaire et contourne la RLS. Par défaut, PostgreSQL en donne l'exécution à PUBLIC
-- (donc à anon). Exemples trouvés dans le code : solde_client_calcule(uuid) renvoie le
-- solde de n'importe quel client à un visiteur non connecté.
--
-- Effet : anon ne peut plus exécuter aucune fonction SECURITY DEFINER, sauf get_carton_public
-- (page publique /carton). authenticated et service_role gardent exactement leurs droits
-- actuels : rien ne change pour l'application une fois connecté. Les déclencheurs ne sont pas concernés (le droit
-- EXECUTE n'est pas vérifié quand un déclencheur se lance).
-- Aucune donnée modifiée. Idempotente. Réversible : GRANT EXECUTE ... TO anon.

BEGIN;

DO $$
DECLARE r record;
BEGIN
  -- Seules les fonctions qu'anon peut exécuter aujourd'hui sont traitées.
  -- Pour chacune, authenticated et service_role gardent EXACTEMENT leur droit actuel :
  -- on ne redonne rien à une fonction interne volontairement fermée (ex. _next_ref, 0086).
  FOR r IN
    SELECT p.oid::regprocedure AS sig,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_ok,
           has_function_privilege('service_role', p.oid, 'EXECUTE') AS srv_ok
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.prokind = 'f'
      AND p.proname <> 'get_carton_public'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
      -- les fonctions des extensions (pgcrypto, etc.) ne sont pas touchées
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    IF r.auth_ok THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig);
    END IF;
    IF r.srv_ok THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
  END LOOP;
END $$;

-- Futures fonctions : plus de droit automatique pour anon.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;

GRANT EXECUTE ON FUNCTION public.get_carton_public(uuid) TO anon, authenticated, service_role;

COMMIT;

-- Contrôles APRÈS application (doivent renvoyer 0 puis true) :
--   SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND p.prosecdef AND p.proname <> 'get_carton_public'
--      AND has_function_privilege('anon', p.oid, 'EXECUTE');
--   SELECT has_function_privilege('anon', 'public.get_carton_public(uuid)', 'EXECUTE');
-- Puis : se connecter à l'ERP (connexion, tableau de bord, une facture), ouvrir /carton/<id>
-- sans être connecté, et un lien de vérification de document.
