ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_required boolean NOT NULL DEFAULT false;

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