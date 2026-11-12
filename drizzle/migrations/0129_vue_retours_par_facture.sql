CREATE OR REPLACE VIEW public.factures_retours_valides WITH (security_invoker = on) AS
SELECT r.facture_id, sum(r.montant)::numeric AS montant_retours
FROM public.retours r
JOIN public.factures f ON f.facture_id = r.facture_id AND f.client_id = r.client_id
WHERE r.facture_id IS NOT NULL
  AND lower(COALESCE(r.statut,'')) IN ('valide','accepte','valide_compta','cloture')
GROUP BY r.facture_id;
REVOKE ALL ON public.factures_retours_valides FROM PUBLIC, anon;
GRANT SELECT ON public.factures_retours_valides TO authenticated, service_role;
COMMENT ON VIEW public.factures_retours_valides IS 'Retours validés par facture (même règle que solde_client_calcule), pour afficher le reste à payer net.';