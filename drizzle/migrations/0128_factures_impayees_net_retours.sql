DROP FUNCTION IF EXISTS public.factures_impayees_client(uuid);
CREATE FUNCTION public.factures_impayees_client(_client_id uuid)
 RETURNS TABLE(facture_id uuid, reference text, date_facture date, montant_total numeric, montant_paye numeric, solde numeric, statut text, montant_retours numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'comptabilite.voir') THEN
    RAISE EXCEPTION 'Permission refusée : comptabilite.voir' USING ERRCODE = '42501';
  END IF;
  -- Le solde d'une facture déduit les retours validés qui lui sont rattachés,
  -- exactement comme le solde client (solde_client_calcule).
  RETURN QUERY
  SELECT f.facture_id, f.reference, f.date_facture, f.montant_total, COALESCE(f.montant_paye,0),
         GREATEST(f.montant_total - COALESCE(f.montant_paye,0) - COALESCE(r.total,0), 0)::numeric,
         f.statut, COALESCE(r.total,0)::numeric
  FROM public.factures f
  LEFT JOIN LATERAL (
    SELECT sum(x.montant) total FROM public.retours x
    WHERE x.facture_id = f.facture_id AND x.client_id = f.client_id
      AND lower(COALESCE(x.statut,'')) IN ('valide','accepte','valide_compta','cloture')
  ) r ON true
  WHERE f.client_id = _client_id AND f.statut IN ('impayee','partielle')
    AND f.montant_total - COALESCE(f.montant_paye,0) - COALESCE(r.total,0) > 0
  ORDER BY f.date_facture ASC;
END; $function$;
REVOKE ALL ON FUNCTION public.factures_impayees_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.factures_impayees_client(uuid) TO authenticated, service_role;