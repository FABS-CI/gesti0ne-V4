CREATE OR REPLACE FUNCTION public.dashboard_overview_full(_exercice_id uuid, _periode_jours integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_since date := current_date - _periode_jours;
  v_ca numeric;
  v_facture numeric;
  v_nb_retards bigint;
  v_montant_retard numeric;
BEGIN
  PERFORM public.assert_permission('dashboard_direction.voir');

  SELECT COALESCE(SUM(montant),0) INTO v_ca
    FROM public.paiements
    WHERE statut = 'valide' AND date_paiement >= v_since;

  SELECT COALESCE(SUM(montant_total),0) INTO v_facture
    FROM public.factures
    WHERE exercice_id = _exercice_id
      AND COALESCE(statut,'') <> 'annulee'
      AND date_facture >= v_since;

  -- Retards : reste = total − payé − retours validés rattachés (même règle que resteFacture / solde client)
  SELECT count(*) FILTER (WHERE x.reste > 0), COALESCE(SUM(x.reste),0)
    INTO v_nb_retards, v_montant_retard
    FROM (
      SELECT GREATEST(0, f.montant_total - COALESCE(f.montant_paye,0) - COALESCE(r.montant_retours,0)) AS reste
        FROM public.factures f
        LEFT JOIN public.factures_retours_valides r ON r.facture_id = f.facture_id
       WHERE f.statut IN ('impayee','partielle') AND f.date_echeance < current_date
    ) x;

  RETURN jsonb_build_object(
    'nbCommandes', COALESCE((SELECT count(*) FROM public.commandes
        WHERE exercice_id = _exercice_id AND date_commande >= v_since), 0),
    'caTotal', v_ca,
    'montantFacture', v_facture,
    'montantEncaisse', v_ca,
    'resteAEncaisser', GREATEST(0, v_facture - v_ca),
    'tauxEncaissement', CASE WHEN v_facture > 0 THEN ROUND((v_ca / v_facture) * 100, 2) ELSE 0 END,
    'parStatut', COALESCE((SELECT jsonb_agg(jsonb_build_object('statut', statut, 'count', c)) FROM (
      SELECT statut, count(*) c FROM public.commandes WHERE exercice_id = _exercice_id GROUP BY statut
    ) x), '[]'::jsonb),
    'caMensuel', COALESCE((SELECT jsonb_agg(jsonb_build_object('y', y, 'm', m, 'ca', ca, 'nb', nb)) FROM (
      SELECT extract(year FROM date_paiement)::int y, extract(month FROM date_paiement)::int m,
             sum(montant) ca, count(*) nb
      FROM public.paiements
      WHERE statut = 'valide'
        AND date_paiement >= (current_date - interval '6 months')
      GROUP BY 1,2 ORDER BY 1,2
    ) x), '[]'::jsonb),
    'recettes', v_ca,
    'depenses', COALESCE((SELECT sum(montant) FROM public.achats WHERE statut = 'paye' AND date_achat >= v_since), 0),
    'solde', v_ca - COALESCE((SELECT sum(montant) FROM public.achats WHERE statut = 'paye' AND date_achat >= v_since), 0),
    'stockBas', '[]'::jsonb, 'nbStockBas', 0,
    'nbRetards', COALESCE(v_nb_retards, 0),
    'montantRetard', COALESCE(v_montant_retard, 0)
  );
END; $function$;