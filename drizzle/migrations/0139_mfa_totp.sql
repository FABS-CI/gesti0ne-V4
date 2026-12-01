-- 0139_mfa_totp
-- Double authentification (MFA) par application (Google Authenticator, Microsoft
-- Authenticator…), avec le MFA natif de Supabase (facteurs TOTP dans auth.mfa_factors).
--
-- Règle : un utilisateur DOIT passer par le code à 6 chiffres (session « aal2 ») si
--   - l'administrateur a coché « MFA obligatoire » pour lui (profiles.mfa_required), ou
--   - il a lui-même activé le MFA (au moins un facteur vérifié).
-- Sinon rien ne change pour lui.
--
-- Effet en base : une policy RESTRICTIVE « mfa_aal2_obligatoire » sur chaque table du
-- schéma public où la RLS est active. Elle ne donne aucun droit ; elle retire tout accès
-- direct aux données (lecture et écriture) à une session qui n'a pas encore saisi son
-- code alors que le MFA est exigé pour elle. Le rôle service_role n'est pas concerné.
--
-- Au moment de l'application : personne n'a de facteur vérifié et mfa_required vaut
-- false partout (valeur par défaut) → AUCUN utilisateur n'est bloqué. Le blocage ne
-- démarre que lorsqu'un administrateur coche « MFA obligatoire » ou qu'un utilisateur
-- active le MFA dans son profil.
--
-- Fonctions serveur de l'application : le middleware global enforceActiveAccount lit le
-- profil avec le jeton de l'utilisateur ; la policy le masque → refus « Double
-- authentification requise », y compris pour celles qui utilisent ensuite service_role.
-- Limite connue : une RPC SECURITY DEFINER appelée directement contourne la RLS ; elle
-- n'est couverte que si elle vérifie elle-même les droits sur des tables protégées.
--
-- Aucune donnée existante modifiée (seule une colonne est ajoutée, à false). Idempotente.
-- Réversible : voir le bloc « Retour arrière » en fin.

BEGIN;

-- 0. Case « MFA obligatoire » par utilisateur. L'ancien système MFA (tables mfa_*,
--    colonnes mfa_required / mfa_enrolled_at) a été supprimé le 20/08/2026
--    (migration 20260820083510) : on ne recrée que la colonne utile, à false pour tous.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_required boolean NOT NULL DEFAULT false;

--    Seul le serveur (service_role : écran Sécurité du Super Administrateur) peut la
--    modifier ; sinon un utilisateur pourrait décocher lui-même son obligation.
--    SECURITY INVOKER volontaire : dans une fonction SECURITY DEFINER, current_user vaut
--    le propriétaire (postgres) et le contrôle laisserait tout passer.
CREATE OR REPLACE FUNCTION public.trg_garde_mfa_required()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.mfa_required IS DISTINCT FROM OLD.mfa_required
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
    RAISE EXCEPTION 'Seul le Super Administrateur peut modifier « MFA obligatoire »'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_garde_mfa_required() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_garde_mfa_required ON public.profiles;
CREATE TRIGGER trg_garde_mfa_required
  BEFORE UPDATE OF mfa_required ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_garde_mfa_required();

-- 1. Le MFA est-il exigé pour cet utilisateur ?
CREATE OR REPLACE FUNCTION public.mfa_exige(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT _user_id IS NOT NULL AND (
    COALESCE((SELECT p.mfa_required FROM public.profiles p WHERE p.id = _user_id), false)
    OR EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = _user_id AND f.status = 'verified'
    )
  );
$$;

-- 2. La session courante satisfait-elle la règle ?
--    Sans utilisateur (service_role, tâches internes) : la policy ne bloque pas
--    (les autres policies décident, comme avant).
CREATE OR REPLACE FUNCTION public.mfa_ok()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT auth.uid() IS NULL
      OR COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR NOT public.mfa_exige(auth.uid());
$$;

-- 3. Statut pour l'écran de connexion (garde des routes, page /mfa).
CREATE OR REPLACE FUNCTION public.mon_statut_mfa()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT jsonb_build_object(
    'obligatoire', COALESCE((SELECT p.mfa_required FROM public.profiles p WHERE p.id = auth.uid()), false),
    'facteur_verifie', EXISTS (
      SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified'
    ),
    'exige', public.mfa_exige(auth.uid()),
    'aal', COALESCE(auth.jwt() ->> 'aal', 'aal1')
  );
$$;

REVOKE ALL ON FUNCTION public.mfa_exige(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mfa_ok() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mon_statut_mfa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_exige(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mfa_ok() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mon_statut_mfa() TO authenticated, service_role;

-- 4. Policy restrictive sur toutes les tables à RLS active du schéma public.
--    « (SELECT public.mfa_ok()) » : évaluée une seule fois par requête, pas par ligne.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS tbl
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity
      AND NOT c.relispartition
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = c.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS mfa_aal2_obligatoire ON %s', r.tbl);
    EXECUTE format(
      'CREATE POLICY mfa_aal2_obligatoire ON %s AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT public.mfa_ok())) WITH CHECK ((SELECT public.mfa_ok()))',
      r.tbl
    );
  END LOOP;
END $$;

COMMIT;

-- Contrôles APRÈS application :
--   -- nombre de tables couvertes = nombre de tables à RLS active (les deux nombres égaux)
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname = 'mfa_aal2_obligatoire';
--   SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--    WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relrowsecurity AND NOT c.relispartition;
--   -- personne n'est encore soumis au MFA (doit renvoyer 0)
--   SELECT count(*) FROM public.profiles WHERE mfa_required;
--
-- Retour arrière (si besoin) :
--   DO $$ DECLARE r record; BEGIN
--     FOR r IN SELECT schemaname, tablename FROM pg_policies
--              WHERE schemaname = 'public' AND policyname = 'mfa_aal2_obligatoire'
--     LOOP EXECUTE format('DROP POLICY mfa_aal2_obligatoire ON %I.%I', r.schemaname, r.tablename); END LOOP;
--   END $$;
--   UPDATE public.profiles SET mfa_required = false;  -- plus personne n'est obligé
--   (garder la colonne : la supprimer ne sert à rien et casserait l'écran Sécurité)
