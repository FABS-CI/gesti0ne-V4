-- Audit global du 02/12/2026 — stock : deux corrections prouvées par test
-- (src/lib/__tests__/audit-stock-0140.test.ts).
--
-- N1. trg_stock_mouvements_guard refusait tout 2e mouvement de même origine, même document,
--     même produit et même sens. Or modifier_commande écrit un mouvement
--     « modification_commande » à CHAQUE modification : une 2e hausse (ou une 2e baisse)
--     de la même commande échouait sur « Doublon détecté ». Ces mouvements sont légitimement
--     répétés (un par modification, chacun sous le verrou de la commande) : l'anti-doublon ne
--     s'applique plus à cette origine. Il reste actif pour toutes les autres (vente, retour,
--     annulation, transfert, achat…).
--
-- N3. _retour_receptionner_core acceptait n'importe quelle quantité reçue : 5 exemplaires
--     retournés, 500 saisis à la réception → +500 en stock. Désormais : quantité reçue entière,
--     entre 0 et la quantité retournée de la ligne, et ligne appartenant au retour ; sinon
--     refus et rien n'est enregistré. Une même ligne ne peut figurer qu'une fois dans la réception.
--     Les mouvements de stock sont regroupés par produit et par sens : deux lignes du même
--     produit (ex. deux lignes « conforme ») ne sont plus refusées « Doublon détecté ».

CREATE OR REPLACE FUNCTION public.trg_stock_mouvements_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_exists boolean;
BEGIN
  -- Verrou pessimiste sur la ligne produit (empêche 2 sorties simultanées)
  PERFORM 1 FROM public.produits WHERE produit_id = NEW.produit_id FOR UPDATE;

  -- Anti-doublon : un même document ne peut pas générer 2 mouvements identiques.
  -- Exception : « modification_commande » (un mouvement par modification, chacun pour l'écart
  -- du moment, sous le verrou FOR UPDATE de la commande).
  IF NEW.origine IS NOT NULL AND NEW.document_id IS NOT NULL
     AND NEW.origine <> 'modification_commande' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.stock_mouvements
      WHERE origine = NEW.origine
        AND document_id = NEW.document_id
        AND produit_id = NEW.produit_id
        AND type = NEW.type
    ) INTO v_exists;
    IF v_exists THEN
      RAISE EXCEPTION 'Doublon détecté : mouvement % déjà enregistré pour le document % (produit %)',
        NEW.type, NEW.document_id, NEW.produit_id
        USING ERRCODE = 'unique_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public._retour_receptionner_core(_retour_id uuid, _lignes jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_retour public.retours; v_user_nom text := public._current_user_display_name();
  v_ligne jsonb; v_appr_id uuid; v_numero text;
  v_etat text; v_etat_produit text; v_qte numeric; v_new_stock numeric;
  v_max numeric; v_trouve boolean; v_grp record;
BEGIN
  SELECT * INTO v_retour FROM public.retours WHERE retour_id=_retour_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Retour introuvable'; END IF;
  IF v_retour.statut NOT IN ('demande_creee','attente_reception') THEN
    RAISE EXCEPTION 'Statut invalide : %', v_retour.statut;
  END IF;
  v_numero := COALESCE(v_retour.numero,v_retour.reference,_retour_id::text);

  -- Chaque ligne une seule fois par réception : sinon la ligne garderait le dernier état saisi
  -- alors que le stock aurait suivi un autre état.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_lignes) e
             GROUP BY e->>'ligne_id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Ligne de retour présente plusieurs fois dans la réception %', v_numero USING ERRCODE = 'P0001';
  END IF;

  FOR v_ligne IN SELECT * FROM jsonb_array_elements(_lignes) LOOP
    v_qte  := COALESCE((v_ligne->>'quantite_recue')::numeric,0);
    -- Plafond : quantité reçue entière, entre 0 et la quantité retournée de la ligne.
    SELECT true, COALESCE(rl.quantite_demandee, rl.quantite, 0) INTO v_trouve, v_max
      FROM public.retour_lignes rl
     WHERE rl.ligne_id = (v_ligne->>'ligne_id')::uuid AND rl.retour_id = _retour_id;
    IF v_trouve IS NULL THEN
      RAISE EXCEPTION 'Ligne % absente du retour %', v_ligne->>'ligne_id', v_numero USING ERRCODE = 'P0001';
    END IF;
    IF v_qte < 0 OR v_qte <> trunc(v_qte) THEN
      RAISE EXCEPTION 'Quantité reçue invalide (%) : nombre entier positif attendu', v_qte USING ERRCODE = 'P0001';
    END IF;
    IF v_qte > v_max THEN
      RAISE EXCEPTION 'Quantité reçue (%) supérieure à la quantité retournée (%) : corrigez la réception', v_qte, v_max
        USING ERRCODE = 'P0001';
    END IF;
    v_trouve := NULL;
    v_etat := COALESCE(NULLIF(v_ligne->>'etat_reception',''),'conforme');
    v_etat_produit := CASE v_etat WHEN 'conforme' THEN 'revendable'
                                  WHEN 'endommage' THEN 'endommage' ELSE 'perdu' END;
    UPDATE public.retour_lignes SET quantite_recue=v_qte, etat_reception=v_etat,
      etat_produit=v_etat_produit,
      commentaire_reception=NULLIF(v_ligne->>'commentaire_reception','')
    WHERE ligne_id=(v_ligne->>'ligne_id')::uuid AND retour_id=_retour_id;
  END LOOP;

  -- Mouvements de stock : un seul par produit et par sens (entrée « revendable », perte
  -- « endommagé / perdu »), quantités additionnées. Deux lignes du même produit ne heurtent
  -- donc plus l'anti-doublon (même origine, même document, même produit, même type).
  -- Ordre par produit : verrous toujours pris dans le même ordre.
  IF v_retour.depot_id IS NOT NULL THEN
    FOR v_grp IN
      SELECT rl.produit_id,
             (rl.etat_produit = 'revendable') AS revendable,
             SUM(rl.quantite_recue) AS qte,
             string_agg(DISTINCT rl.etat_produit, ', ' ORDER BY rl.etat_produit) AS etats,
             string_agg(NULLIF(rl.commentaire_reception,''), ' | ') AS commentaires
        FROM public.retour_lignes rl
       WHERE rl.retour_id = _retour_id
         AND rl.produit_id IS NOT NULL
         AND rl.quantite_recue > 0
         AND rl.ligne_id IN (SELECT (e->>'ligne_id')::uuid FROM jsonb_array_elements(_lignes) e)
       GROUP BY rl.produit_id, (rl.etat_produit = 'revendable')
       ORDER BY rl.produit_id, (rl.etat_produit = 'revendable')
    LOOP
      IF v_grp.revendable THEN
        INSERT INTO public.stocks_depots (produit_id, depot_id, quantite)
        VALUES (v_grp.produit_id, v_retour.depot_id, v_grp.qte)
        ON CONFLICT (produit_id, depot_id) DO UPDATE
          SET quantite = public.stocks_depots.quantite + EXCLUDED.quantite, updated_at=now();
        SELECT quantite INTO v_new_stock FROM public.stocks_depots
          WHERE produit_id=v_grp.produit_id AND depot_id=v_retour.depot_id;
        INSERT INTO public.stock_mouvements (produit_id, depot_id, type, quantite, quantite_entree,
          stock_resultant, motif, origine, document_id, document_reference, document_table, user_id, user_nom)
        VALUES (v_grp.produit_id, v_retour.depot_id, 'entree', v_grp.qte, v_grp.qte, v_new_stock,
          'Retour client (revendable)', 'retour', _retour_id, v_numero, 'retours', auth.uid(), v_user_nom);
      ELSE
        SELECT quantite INTO v_new_stock FROM public.stocks_depots
          WHERE produit_id=v_grp.produit_id AND depot_id=v_retour.depot_id;
        INSERT INTO public.stock_mouvements (produit_id, depot_id, type, quantite, quantite_entree,
          quantite_sortie, stock_resultant, motif, origine, document_id, document_reference,
          document_table, user_id, user_nom, observation)
        VALUES (v_grp.produit_id, v_retour.depot_id, 'perte', v_grp.qte, 0, 0, COALESCE(v_new_stock,0),
          'Retour client ('||v_grp.etats||') — non réintégré', 'retour', _retour_id, v_numero,
          'retours', auth.uid(), v_user_nom, v_grp.commentaires);
      END IF;
    END LOOP;
  END IF;

  UPDATE public.retours SET statut='attente_validation_compta', receptionne_par=auth.uid(),
    receptionne_par_nom=v_user_nom, receptionne_at=now(), version_no=version_no+1, updated_at=now()
  WHERE retour_id=_retour_id;

  UPDATE public.workflow_approvals SET statut='valide', approbateur_id=auth.uid(),
    approbateur_nom=v_user_nom, decided_at=now(), version_no=version_no+1
  WHERE id=v_retour.workflow_approval_id;

  INSERT INTO public.workflow_approvals (workflow_code, module, entity_type, entity_id, reference,
    statut, demandeur_id, demandeur_nom, metadata)
  VALUES ('retour_valider_compta','retours','retour',_retour_id,v_numero,'en_attente',
    auth.uid(), v_user_nom, jsonb_build_object('etape','validation_comptable'))
  RETURNING id INTO v_appr_id;
  UPDATE public.retours SET workflow_approval_id=v_appr_id WHERE retour_id=_retour_id;

  PERFORM public._retour_audit(_retour_id,'retour.receptionne',
    jsonb_build_object('lignes',_lignes,'depot_id',v_retour.depot_id));
END$function$;
