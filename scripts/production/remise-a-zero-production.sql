-- =====================================================================================
-- REMISE À ZÉRO AVANT LA MISE EN PRODUCTION — gesti0ne-V4 (FABS-CI)
-- =====================================================================================
-- À exécuter UNE SEULE FOIS, APRÈS une sauvegarde complète de la base.
-- Ce n'est PAS une migration : ne jamais le copier dans drizzle/migrations.
-- Tout ou rien : une seule transaction ; à la moindre erreur, rien n'est supprimé.
--
-- GARDÉ (référentiel) : clients, produits, fournisseurs, employés et dossiers RH (contrats,
--   absences, congés, évaluations, missions), dépôts, transporteurs, véhicules, livreurs,
--   plan comptable, journaux, exercices, paramètres (entreprise, paie, FNE, documents),
--   utilisateurs, rôles et droits, journaux d'audit et de connexion, codes clients
--   (client_code_counters) et matricules employés.
--
-- VIDÉ (mouvements d'essai) : ventes, encaissements, retours, logistique, achats, stock,
--   comptabilité, trésorerie, facture électronique (essais sandbox), notifications.
--   La PAIE n'est pas vidée (bulletins, déclarations) : décision à part.
--
-- REMIS À ZÉRO : numéros de documents (FAC, CMD, BL, PRO, PAI, RET, SPC, INC, INV, APP, TRN
--   repartent à 00001), quantités en stock, solde et points des clients.
--   Ensuite : saisir le stock réel par un inventaire initial dans chaque dépôt, et les
--   dettes clients réelles éventuelles en soldes d'ouverture.
-- =====================================================================================

BEGIN;

SET LOCAL lock_timeout = '15s';

DO $remise$
DECLARE
  -- Mouvements à vider. Une table absente de la base est signalée et ignorée.
  v_vider constant text[] := ARRAY[
    -- Ventes et encaissements
    'commandes', 'commande_lignes', 'proformas', 'proforma_lignes',
    'factures', 'paiements', 'payment_allocations', 'payment_line_allocations',
    'payment_line_allocation_audit', 'paiement_annulations_audit',
    'retours', 'retour_lignes', 'retours_suppression_audit', 'remboursements_clients',
    'specimens', 'specimen_lignes', 'crm_interactions', 'historique_envois',
    -- Logistique
    'bons_livraison', 'colis', 'colis_lignes', 'colis_statut_historique',
    'tournees', 'livraisons', 'livraisons_commande', 'livsuivi_commandes', 'livsuivi_historique',
    'expeditions', 'couts_logistiques', 'couts_logistiques_audit',
    'incidents', 'incident_lignes', 'incident_alerts',
    -- Achats et stock
    'achats', 'achat_lignes', 'paiements_achats', 'approvisionnements', 'approvisionnement_lignes',
    'transferts', 'transfert_lignes', 'stock_mouvements', 'audit_stock', 'alertes_stock',
    'inventaires', 'inventaire_lignes', 'workflow_approvals',
    -- Comptabilité et trésorerie
    'ecritures_comptables', 'ecriture_lignes', 'transactions',
    'balances_importees', 'balances_importees_lots',
    'soldes_ouverture_clients', 'soldes_ouverture_fournisseurs',
    'etats_financiers_dossiers', 'exercice_cloture_journal', 'exercices_reouvertures',
    -- Facture électronique (essais sandbox) et pièces liées aux documents
    'fne_factures', 'fne_logs', 'fne_declarations', 'fne_sign_locks',
    'document_drafts', 'document_certifications', 'document_notes', 'document_verification_logs',
    -- Divers
    'notifications',
    -- Compteurs des numéros de documents : vides => prochain numéro 00001
    'numerotation_compteurs'
  ];
  v_presentes text[];
  v_absentes text[];
BEGIN
  -- 1. Garde-fou : aucune facture réellement certifiée par la DGI ne doit être effacée.
  IF to_regclass('public.fne_factures') IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fne_factures
    WHERE validated_at IS NOT NULL AND statut IS DISTINCT FROM 'sandbox'
  ) THEN
    RAISE EXCEPTION 'Arrêt : au moins une facture FNE est certifiée (hors sandbox). Rien n''a été supprimé.';
  END IF;

  SELECT
    array_agg(format('public.%I', t) ORDER BY t) FILTER (WHERE to_regclass('public.' || t) IS NOT NULL),
    array_agg(t ORDER BY t) FILTER (WHERE to_regclass('public.' || t) IS NULL)
  INTO v_presentes, v_absentes
  FROM unnest(v_vider) AS t;

  IF v_absentes IS NOT NULL THEN
    RAISE NOTICE 'Tables absentes, ignorées : %', array_to_string(v_absentes, ', ');
  END IF;

  -- 2. Stock et soldes clients à zéro (avant de vider les mouvements, pour qu'aucun
  --    déclencheur de mise à jour ne laisse de trace dans une table déjà vidée).
  IF to_regclass('public.stocks_depots') IS NOT NULL THEN
    UPDATE public.stocks_depots SET quantite = 0 WHERE quantite IS DISTINCT FROM 0;
  END IF;
  IF to_regclass('public.produits') IS NOT NULL THEN
    UPDATE public.produits SET stock = 0 WHERE stock IS DISTINCT FROM 0;
  END IF;
  IF to_regclass('public.clients') IS NOT NULL THEN
    UPDATE public.clients SET solde = 0, solde_points = 0
    WHERE solde IS DISTINCT FROM 0 OR solde_points IS DISTINCT FROM 0;
  END IF;

  -- 3. Vidage. TRUNCATE sans CASCADE : si une table GARDÉE pointe vers une table vidée,
  --    PostgreSQL refuse et toute la transaction est annulée (aucune perte silencieuse).
  --    TRUNCATE ne déclenche pas les protections ligne par ligne (« facture non
  --    supprimable »…), qui restent actives pour l'application.
  EXECUTE 'TRUNCATE TABLE ' || array_to_string(v_presentes, ', ') || ' RESTART IDENTITY';

  RAISE NOTICE 'Remise à zéro faite : % tables vidées.', array_length(v_presentes, 1);
END
$remise$;

COMMIT;

-- Contrôle à lancer juste après (lecture seule) : tout doit valoir 0.
-- SELECT
--   (SELECT count(*) FROM public.factures)              AS factures,
--   (SELECT count(*) FROM public.paiements)             AS paiements,
--   (SELECT count(*) FROM public.commandes)             AS commandes,
--   (SELECT count(*) FROM public.stock_mouvements)      AS mouvements_stock,
--   (SELECT count(*) FROM public.ecritures_comptables)  AS ecritures,
--   (SELECT count(*) FROM public.numerotation_compteurs) AS compteurs,
--   (SELECT coalesce(sum(quantite), 0) FROM public.stocks_depots) AS stock_total,
--   (SELECT coalesce(sum(abs(solde)), 0) FROM public.clients)     AS soldes_clients;
