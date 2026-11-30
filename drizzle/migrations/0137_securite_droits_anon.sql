-- 0137_securite_droits_anon
-- Retire au rôle anon (visiteur non connecté) les droits dont aucune page publique n'a besoin.
-- Aucune donnée modifiée, aucune table ni colonne supprimée : uniquement des droits.
-- Les droits de authenticated et de service_role ne sont PAS modifiés.
--
-- Ce dont le public a réellement besoin (vérifié dans le code au 30/11/2026) :
--   - /carton/$colisId : supabase.rpc('get_carton_public') avec le rôle anon
--     → fonction SECURITY DEFINER, seul droit gardé : EXECUTE pour anon.
--   - /api/public/verify-doc, /api/public/carton/$colisId/bl, /api/public/backup.cron :
--     passent par supabaseAdmin (service_role) → aucun droit anon nécessaire.
--   - /auth et /reset-password : Supabase Auth uniquement ; les appels à la base
--     (log_user_login, list_user_permissions, rbac2_user_roles) se font APRÈS connexion.
--
-- Idempotente : peut être rejouée sans effet de bord.

BEGIN;

-- 1. Les 7 fonctions signalées par le contrôle du 30/11 : plus d'exécution par anon ni PUBLIC.
--    Toutes les signatures (surcharges) sont traitées. authenticated et service_role gardent EXECUTE
--    (utilisées par l'app et par des policies RLS).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'calcul_solde_fournisseur',
        'has_permission_legacy',
        'has_permission_v2_legacy',
        'rbac3_has_code',
        'is_rbac3_super_admin',
        '_compta_exercice_clos',
        '_plan_compte_utilise'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;

-- 2. Tables, vues et séquences du schéma public : anon n'a plus aucun droit.
--    La RLS reste en place ; elle n'est plus la seule barrière.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- 3. Les futures tables et séquences créées par ce rôle ne donneront plus de droits à anon.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

-- 4. Le suivi public de carton doit continuer à fonctionner.
GRANT EXECUTE ON FUNCTION public.get_carton_public(uuid) TO anon, authenticated, service_role;

COMMIT;

-- Contrôles à lancer APRÈS application (doivent renvoyer 0, 0 puis true) :
--   SELECT count(*) FROM information_schema.role_table_grants
--    WHERE grantee = 'anon' AND table_schema = 'public';
--   SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND p.proname IN ('calcul_solde_fournisseur','has_permission_legacy','has_permission_v2_legacy',
--                        'rbac3_has_code','is_rbac3_super_admin','_compta_exercice_clos','_plan_compte_utilise')
--      AND has_function_privilege('anon', p.oid, 'EXECUTE');
--   SELECT has_function_privilege('anon', 'public.get_carton_public(uuid)', 'EXECUTE');
-- Puis ouvrir une page /carton/<id> sans être connecté, et un lien de vérification de document.
