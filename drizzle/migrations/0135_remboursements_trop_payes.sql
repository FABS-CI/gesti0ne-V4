CREATE TABLE public.remboursements_clients (
  remboursement_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  client_id uuid NOT NULL REFERENCES public.clients(client_id),
  facture_id uuid NOT NULL REFERENCES public.factures(facture_id),
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  date_remboursement date NOT NULL,
  mode_paiement text NOT NULL,
  notes text,
  statut text NOT NULL DEFAULT 'valide' CHECK (statut IN ('valide','annule')),
  exercice_id uuid,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.remboursements_clients TO authenticated;
GRANT ALL ON public.remboursements_clients TO service_role;
ALTER TABLE public.remboursements_clients ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture remboursements" ON public.remboursements_clients FOR SELECT TO authenticated
  USING (public.account_is_active(auth.uid()) AND (public.has_permission(auth.uid(),'paiements.lire') OR public.has_permission(auth.uid(),'comptabilite.voir')));
CREATE INDEX remboursements_clients_client_idx ON public.remboursements_clients(client_id);
CREATE INDEX remboursements_clients_facture_idx ON public.remboursements_clients(facture_id);

CREATE OR REPLACE FUNCTION public.solde_client_calcule(_client_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT
    COALESCE((SELECT sum(f.montant_total) FROM public.factures f
              WHERE f.client_id = _client_id
                AND lower(COALESCE(f.statut, '')) NOT IN ('annule', 'annulee', 'avoir')), 0)
  - COALESCE((SELECT sum(pa.montant) FROM public.payment_allocations pa
              JOIN public.paiements p ON p.paiement_id = pa.paiement_id AND p.statut = 'valide'
              JOIN public.factures f ON f.facture_id = pa.facture_id
              WHERE f.client_id = _client_id), 0)
  - COALESCE((SELECT sum(r.montant) FROM public.retours r
              WHERE r.client_id = _client_id
                AND lower(COALESCE(r.statut, '')) IN ('valide', 'accepte', 'valide_compta', 'cloture')), 0)
  + COALESCE((SELECT sum(rb.montant) FROM public.remboursements_clients rb
              WHERE rb.client_id = _client_id AND rb.statut = 'valide'), 0)
$function$;

-- Trop-payé encore remboursable d'une facture.
CREATE OR REPLACE FUNCTION public.facture_trop_paye(_facture_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT GREATEST(
    COALESCE((SELECT sum(pa.montant) FROM public.payment_allocations pa
              JOIN public.paiements p ON p.paiement_id = pa.paiement_id AND p.statut = 'valide'
              WHERE pa.facture_id = f.facture_id), 0)
    + COALESCE((SELECT sum(r.montant) FROM public.retours r
              WHERE r.facture_id = f.facture_id AND r.client_id = f.client_id
                AND lower(COALESCE(r.statut,'')) IN ('valide','accepte','valide_compta','cloture')), 0)
    - f.montant_total
    - COALESCE((SELECT sum(rb.montant) FROM public.remboursements_clients rb
              WHERE rb.facture_id = f.facture_id AND rb.statut = 'valide'), 0), 0)
  FROM public.factures f WHERE f.facture_id = _facture_id
$function$;
REVOKE EXECUTE ON FUNCTION public.facture_trop_paye(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.facture_trop_paye(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.enregistrer_remboursement_client(
  _facture_id uuid, _montant numeric, _date date, _mode text, _notes text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE f record; v_dispo numeric; v_id uuid; v_ref text; v_ex uuid; m record; v_journal uuid; v_ecr uuid; v_lib text;
BEGIN
  PERFORM public.assert_permission('paiements.valider');
  IF NOT public.account_is_active(auth.uid()) THEN RAISE EXCEPTION 'Compte inactif' USING ERRCODE='42501'; END IF;
  IF _montant IS NULL OR _montant <= 0 THEN RAISE EXCEPTION 'Montant invalide'; END IF;
  IF _date IS NULL OR _date > current_date THEN RAISE EXCEPTION 'Date de remboursement invalide'; END IF;
  IF coalesce(btrim(_mode),'') = '' THEN RAISE EXCEPTION 'Moyen de remboursement obligatoire'; END IF;
  PERFORM pg_advisory_xact_lock(19271110,122);
  SELECT * INTO f FROM public.factures WHERE facture_id = _facture_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable'; END IF;
  v_dispo := public.facture_trop_paye(_facture_id);
  IF round(_montant,2) > round(v_dispo,2) THEN
    RAISE EXCEPTION 'Remboursement refusé : trop-payé disponible %, demandé %', public._fmt_fcfa(v_dispo::text), public._fmt_fcfa(_montant::text);
  END IF;
  v_ex := public._resolve_exercice_id(_date);
  IF v_ex IS NOT NULL AND public._compta_exercice_clos(v_ex) THEN RAISE EXCEPTION 'Exercice clôturé pour cette date'; END IF;
  v_ref := public._next_ref('RMB', 'public.remboursements_clients'::regclass, 'reference');
  INSERT INTO public.remboursements_clients(reference, client_id, facture_id, montant, date_remboursement, mode_paiement, notes, exercice_id)
  VALUES (v_ref, f.client_id, _facture_id, round(_montant,2), _date, lower(btrim(_mode)), nullif(btrim(_notes),''), v_ex)
  RETURNING remboursement_id INTO v_id;

  SELECT * INTO m FROM public._compte_mode_paiement(lower(btrim(_mode)));
  v_journal := public._journal_id(m.journal);
  v_lib := 'Remboursement trop-payé ' || coalesce(f.reference,'') || ' - ' || coalesce(f.client_nom,'');
  INSERT INTO public.ecritures_comptables (reference, journal_id, journal, date_ecriture, libelle, montant, statut, piece_ref, exercice_id)
  VALUES (v_ref, v_journal, m.journal, _date, v_lib, round(_montant,2), 'valide', 'RMB:' || v_id::text, v_ex)
  RETURNING ecriture_id INTO v_ecr;
  INSERT INTO public.ecriture_lignes (ecriture_id, numero_compte, compte, compte_libelle, libelle, debit, credit) VALUES
    (v_ecr, '411', '411', 'Clients', v_lib, round(_montant,2), 0),
    (v_ecr, m.compte, m.compte,
     CASE m.compte WHEN '571' THEN 'Caisse' WHEN '521' THEN 'Banque' WHEN '585' THEN 'Mobile Money' ELSE 'Trésorerie' END,
     v_lib, 0, round(_montant,2));

  PERFORM public._recalc_solde_client_internal(f.client_id);
  RETURN v_id;
END $function$;
REVOKE EXECUTE ON FUNCTION public.enregistrer_remboursement_client(uuid,numeric,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enregistrer_remboursement_client(uuid,numeric,date,text,text) TO authenticated;