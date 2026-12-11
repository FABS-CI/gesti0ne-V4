-- 0146_crm_dashboard_listes
-- Page « CRM & Analyses commerciales » (/clients/dashboard) : les graphiques et les
-- 4 classements étaient toujours vides. Depuis le 16/07/2026 (migration Lovable
-- 20260716084920, reprise le 17/07 par 20260717102530, 20260717132445 et 20260717135046),
-- crm_dashboard renvoie '[]' en dur pour toutes les listes. Cette migration les recalcule.
--
-- NE CHANGE PAS :
--   - les 5 indicateurs du haut (ca_total, montant_facture, montant_encaisse,
--     reste_a_encaisser, taux_encaissement, nb_commandes, nb_clients) : calcul recopié
--     à l'identique de 20260717135046 ;
--   - la permission (dashboard_direction.voir), SECURITY DEFINER, search_path ;
--   - aucune table, colonne, donnée, politique RLS ni autre fonction.
--
-- RÈGLES DES LISTES (période _from/_to, bornes incluses, NULL = sans borne) :
--   A. Listes en CA (règle du 17/07 : CA = paiements validés) —
--      ca_mensuel, top_clients, par_type_client, par_ville, top_representants :
--      paiements statut = 'valide', date_paiement dans la période.
--      Le client est celui de la facture payée (paiements.facture_id -> factures.client_id).
--      Un paiement sans facture compte dans ca_mensuel, mais dans aucun classement client.
--      ca_mensuel.nb = nombre de paiements du mois.
--      top_clients.nb = nombre de commandes vendues du client dans la période (définition B).
--   B. Listes produits — par_niveau, par_categorie, top_produits, flop_produits :
--      lignes des commandes vendues (statut validee, facturee ou livree) dont
--      date_commande est dans la période, MOINS les lignes des retours validés de ces
--      commandes (mêmes statuts que la vue factures_retours_valides, 0129), par produit.
--      qte = quantités nettes ; ca = montant des lignes net (total_ligne), donc facturé,
--      pas encaissé : un paiement n'est pas ventilé par produit.
--      Un produit dont la quantité nette est 0 ou moins n'apparaît pas.
--   Les classements sont limités à 20 lignes ; par_niveau et par_categorie ne le sont pas.
--
-- Idempotente (CREATE OR REPLACE). Réversible : rejouer 20260717135046.

BEGIN;

CREATE OR REPLACE FUNCTION public.crm_dashboard(_from date DEFAULT NULL::date, _to date DEFAULT NULL::date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ca numeric;
  v_facture numeric;
  v_listes jsonb;
BEGIN
  PERFORM public.assert_permission('dashboard_direction.voir');

  -- Indicateurs du haut : inchangés (copie de 20260717135046).
  SELECT COALESCE(SUM(montant),0) INTO v_ca
    FROM public.paiements
    WHERE statut = 'valide'
      AND (_from IS NULL OR date_paiement >= _from)
      AND (_to IS NULL OR date_paiement <= _to);

  SELECT COALESCE(SUM(montant_total),0) INTO v_facture
    FROM public.factures
    WHERE COALESCE(statut,'') <> 'annulee'
      AND (_from IS NULL OR date_facture >= _from)
      AND (_to IS NULL OR date_facture <= _to);

  -- Listes.
  WITH enc AS (
    -- A. Paiements validés de la période, avec le client de la facture payée.
    SELECT p.montant, p.date_paiement, c.client_id, c.nom AS client_nom,
           c.type_client, c.ville, c.representant
    FROM public.paiements p
    LEFT JOIN public.factures f ON f.facture_id = p.facture_id
    LEFT JOIN public.clients c ON c.client_id = f.client_id
    WHERE p.statut = 'valide'
      AND (_from IS NULL OR p.date_paiement >= _from)
      AND (_to IS NULL OR p.date_paiement <= _to)
  ),
  cmd AS (
    -- B. Commandes vendues de la période.
    SELECT commande_id, client_id
    FROM public.commandes
    WHERE statut IN ('validee','facturee','livree')
      AND (_from IS NULL OR date_commande >= _from)
      AND (_to IS NULL OR date_commande <= _to)
  ),
  mouv AS (
    -- Lignes vendues (+) et lignes retournées validées (-) de ces commandes.
    SELECT cl.produit_id, cl.designation,
           COALESCE(cl.quantite,0) AS qte, COALESCE(cl.total_ligne,0) AS ca
    FROM public.commande_lignes cl
    JOIN cmd ON cmd.commande_id = cl.commande_id
    UNION ALL
    SELECT rl.produit_id, rl.designation,
           -COALESCE(rl.quantite,0), -COALESCE(rl.total_ligne,0)
    FROM public.retour_lignes rl
    JOIN public.retours r ON r.retour_id = rl.retour_id
    JOIN cmd ON cmd.commande_id = r.commande_id
    WHERE lower(COALESCE(r.statut,'')) IN ('valide','accepte','valide_compta','cloture')
  ),
  prod AS (
    -- Ventes nettes par produit (les lignes sans produit sont regroupées par désignation).
    SELECT COALESCE(pr.titre, max(m.designation)) AS label,
           pr.niveau, pr.categorie,
           SUM(m.qte) AS qte, SUM(m.ca) AS ca
    FROM mouv m
    LEFT JOIN public.produits pr ON pr.produit_id = m.produit_id
    GROUP BY COALESCE(m.produit_id::text, m.designation), pr.titre, pr.niveau, pr.categorie
    HAVING SUM(m.qte) > 0
  )
  SELECT jsonb_build_object(
    'ca_mensuel', (SELECT COALESCE(jsonb_agg(x ORDER BY x.mois), '[]'::jsonb) FROM (
        SELECT to_char(date_trunc('month', date_paiement), 'YYYY-MM') AS mois,
               SUM(montant) AS ca, count(*) AS nb
        FROM enc GROUP BY 1) x),
    'top_clients', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.client_nom), '[]'::jsonb) FROM (
        SELECT e.client_id, e.client_nom, e.type_client, e.ville, SUM(e.montant) AS ca,
               (SELECT count(*) FROM cmd WHERE cmd.client_id = e.client_id) AS nb
        FROM enc e WHERE e.client_id IS NOT NULL
        GROUP BY e.client_id, e.client_nom, e.type_client, e.ville
        ORDER BY ca DESC, e.client_nom LIMIT 20) x),
    'par_type_client', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.label), '[]'::jsonb) FROM (
        SELECT type_client AS label, SUM(montant) AS ca, count(DISTINCT client_id) AS nb
        FROM enc WHERE type_client IS NOT NULL AND type_client <> ''
        GROUP BY type_client) x),
    'par_ville', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.label), '[]'::jsonb) FROM (
        SELECT ville AS label, SUM(montant) AS ca
        FROM enc WHERE ville IS NOT NULL AND ville <> ''
        GROUP BY ville ORDER BY ca DESC, ville LIMIT 20) x),
    'top_representants', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.label), '[]'::jsonb) FROM (
        SELECT representant AS label, SUM(montant) AS ca, count(DISTINCT client_id) AS nb_clients
        FROM enc WHERE representant IS NOT NULL AND representant <> ''
        GROUP BY representant ORDER BY ca DESC, representant LIMIT 20) x),
    'par_niveau', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.label), '[]'::jsonb) FROM (
        SELECT niveau AS label, SUM(ca) AS ca, SUM(qte) AS qte
        FROM prod WHERE niveau IS NOT NULL AND niveau <> ''
        GROUP BY niveau) x),
    'par_categorie', (SELECT COALESCE(jsonb_agg(x ORDER BY x.ca DESC, x.label), '[]'::jsonb) FROM (
        SELECT categorie AS label, SUM(ca) AS ca, SUM(qte) AS qte
        FROM prod WHERE categorie IS NOT NULL AND categorie <> ''
        GROUP BY categorie) x),
    'top_produits', (SELECT COALESCE(jsonb_agg(x ORDER BY x.qte DESC, x.label), '[]'::jsonb) FROM (
        SELECT label, qte, ca FROM prod ORDER BY qte DESC, label LIMIT 20) x),
    'flop_produits', (SELECT COALESCE(jsonb_agg(x ORDER BY x.qte ASC, x.label), '[]'::jsonb) FROM (
        SELECT label, qte, ca FROM prod ORDER BY qte ASC, label LIMIT 20) x)
  ) INTO v_listes;

  RETURN jsonb_build_object(
    'ca_total', v_ca,                       -- CA = paiements encaissés
    'montant_facture', v_facture,
    'montant_encaisse', v_ca,
    'reste_a_encaisser', GREATEST(0, v_facture - v_ca),
    'taux_encaissement', CASE WHEN v_facture > 0 THEN ROUND((v_ca / v_facture) * 100, 2) ELSE 0 END,
    'nb_commandes', COALESCE((SELECT count(*) FROM public.commandes
       WHERE (_from IS NULL OR date_commande >= _from) AND (_to IS NULL OR date_commande <= _to)), 0),
    'nb_clients', COALESCE((SELECT count(DISTINCT client_id) FROM public.commandes
       WHERE (_from IS NULL OR date_commande >= _from) AND (_to IS NULL OR date_commande <= _to)), 0)
  ) || v_listes;
END; $function$;

-- Droits : comme après 0145 (pas d'anon).
REVOKE EXECUTE ON FUNCTION public.crm_dashboard(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_dashboard(date, date) TO authenticated, service_role;

COMMIT;

-- Contrôles APRÈS application :
--   SELECT has_function_privilege('anon', 'public.crm_dashboard(date,date)', 'EXECUTE');          -> false
--   SELECT has_function_privilege('authenticated', 'public.crm_dashboard(date,date)', 'EXECUTE'); -> true
-- Puis, connecté avec un compte direction, ouvrir /clients/dashboard :
--   - les 5 chiffres du haut sont IDENTIQUES à avant (même période) ;
--   - les 6 graphiques et les 4 classements sont remplis ; les boutons PDF sont actifs.
