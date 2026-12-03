ALTER TABLE public.remboursements_clients
  ADD COLUMN IF NOT EXISTS annule_le timestamptz,
  ADD COLUMN IF NOT EXISTS annule_par uuid,
  ADD COLUMN IF NOT EXISTS motif_annulation text;

CREATE OR REPLACE FUNCTION public.annuler_remboursement_client(_remboursement_id uuid, _motif text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r record;
BEGIN
  PERFORM public.assert_permission('paiements.annuler');
  IF NOT public.account_is_active(auth.uid()) THEN
    RAISE EXCEPTION 'Compte inactif' USING ERRCODE = '42501';
  END IF;
  IF length(coalesce(btrim(_motif), '')) < 3 THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire';
  END IF;

  PERFORM pg_advisory_xact_lock(19271110, 122);
  SELECT * INTO r FROM public.remboursements_clients
   WHERE remboursement_id = _remboursement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remboursement introuvable'; END IF;
  IF r.statut = 'annule' THEN
    RAISE EXCEPTION 'Remboursement % déjà annulé', r.reference;
  END IF;
  PERFORM 1 FROM public.factures WHERE facture_id = r.facture_id FOR UPDATE;

  UPDATE public.remboursements_clients
     SET statut = 'annule', annule_le = now(), annule_par = auth.uid(),
         motif_annulation = btrim(_motif)
   WHERE remboursement_id = _remboursement_id;

  PERFORM public._delete_ecriture_piece('RMB:' || _remboursement_id::text);
  PERFORM public._recalc_solde_client_internal(r.client_id);
END $function$;

REVOKE EXECUTE ON FUNCTION public.annuler_remboursement_client(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.annuler_remboursement_client(uuid, text) TO authenticated, service_role;