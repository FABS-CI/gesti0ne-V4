-- 0140_annulation_remboursements
-- Audit du 30/11, R4 : un remboursement de trop-payé (0135) ne pouvait pas être annulé.
-- Le statut « annule » existait mais aucune fonction ne l'utilisait ; une erreur de saisie
-- restait donc dans le solde du client et dans la comptabilité (411 / trésorerie).
--
-- annuler_remboursement_client(id, motif) :
--   - permission « paiements.annuler » (la même que pour annuler un paiement) ;
--   - motif obligatoire, conservé avec la date et l'auteur de l'annulation ;
--   - statut « annule » : le remboursement sort du solde (solde_client_calcule), du
--     trop-payé remboursable (facture_trop_paye), du relevé et des écrans, qui ne lisent
--     que les remboursements « valide » ;
--   - l'écriture RMB est CONTRE-PASSÉE (jamais supprimée) par _delete_ecriture_piece,
--     comme pour les factures et paiements annulés (0108) ;
--   - solde du client recalculé ; même verrou financier que l'enregistrement (0135).
-- Aucune donnée existante modifiée. Idempotente.

BEGIN;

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

COMMIT;

-- Contrôle APRÈS application (doit renvoyer 3 colonnes et true) :
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'remboursements_clients'
--      AND column_name IN ('annule_le', 'annule_par', 'motif_annulation');
--   SELECT has_function_privilege('authenticated', 'public.annuler_remboursement_client(uuid,text)', 'EXECUTE');
-- Essai réel : sur une facture de test avec trop-payé, enregistrer un remboursement, l'annuler,
-- vérifier que le trop-payé redevient disponible, que le solde client revient à sa valeur
-- d'avant, et que le journal contient l'écriture RMB et sa contre-passation CP-RMB-….
