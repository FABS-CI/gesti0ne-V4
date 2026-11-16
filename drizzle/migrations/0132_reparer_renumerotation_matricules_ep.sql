CREATE OR REPLACE FUNCTION public.renumber_employes_matricules(_prefix text DEFAULT 'EP')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer := 0;
  v_base bigint;
BEGIN
  IF NOT public.has_role(auth.uid(), 'super_admin') THEN
    RAISE EXCEPTION 'Permission refusée' USING ERRCODE = '42501';
  END IF;
  IF _prefix IS DISTINCT FROM 'EP' THEN
    RAISE EXCEPTION 'Le format de matricule autorisé est EP-NN';
  END IF;

  SELECT count(*)::integer INTO v_n FROM public.employes;
  SELECT GREATEST(
           count(*),
           COALESCE(max(substring(matricule FROM '^EP-([0-9]+)$')::bigint), 0)
         ) + 1000000
    INTO v_base
    FROM public.employes;

  -- Valeurs intermédiaires valides et hors de la plage finale : la contrainte
  -- EP-NN et l'unicité restent respectées à chaque ligne pendant l'opération.
  WITH ordered AS (
    SELECT employe_id,
           row_number() OVER (ORDER BY date_embauche ASC NULLS LAST, created_at ASC, employe_id) AS n
    FROM public.employes
  )
  UPDATE public.employes e
     SET matricule = 'EP-' || (v_base + ordered.n)::text
    FROM ordered
   WHERE ordered.employe_id = e.employe_id;

  WITH ordered AS (
    SELECT employe_id,
           row_number() OVER (ORDER BY date_embauche ASC NULLS LAST, created_at ASC, employe_id) AS n
    FROM public.employes
  )
  UPDATE public.employes e
     SET matricule = 'EP-' || lpad(ordered.n::text, 2, '0')
    FROM ordered
   WHERE ordered.employe_id = e.employe_id;

  PERFORM setval('public.employe_ref_seq', GREATEST(v_n, 1));
  RETURN v_n;
END;
$function$;