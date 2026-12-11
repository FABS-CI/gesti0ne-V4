-- 0147_approvisionnements_commandes_receptions
-- Stocks & Logistique → Approvisionnements : commandes fournisseurs et réceptions
-- (multiples, partielles), sans second système d'approvisionnement.
--
-- RÉUTILISE la table achats (et achat_lignes) :
--   - commande fournisseur = ligne achats avec est_commande = true, statut 'commande'
--     (ouverte) ou 'annule'. Référence CF-AAAA-NNNNN (compteur _next_ref). Aucun
--     mouvement de stock, aucune écriture comptable (statut hors confirme/receptionne/paye).
--   - réception = ligne achats reliée à sa commande par commande_achat_id, statut
--     'brouillon' (aucun stock) puis 'recu' à la validation (entrée en stock).
--   - approvisionnement direct = ligne achats sans commande (comme aujourd'hui), avec
--     la quantité prévue dans achat_lignes.quantite_commandee.
--
-- NE CHANGE PAS : enregistrer_approvisionnement, modifier_approvisionnement, les
-- anciens approvisionnements (colonnes nouvelles à NULL / false), la comptabilité,
-- les droits (achats.creer, achats.modifier, stocks.modifier via ajuster_stock_depot).
--
-- Statuts : les deux déclencheurs de garde (guard_achat_status, trg_guard_statut_achats)
-- reçoivent UNIQUEMENT des transitions en plus (brouillon → recu, et l'annulation d'une
-- commande ou d'un brouillon) ; aucune transition existante n'est retirée.

-- 1. Colonnes -----------------------------------------------------------------
ALTER TABLE public.achats ADD COLUMN IF NOT EXISTS est_commande boolean NOT NULL DEFAULT false;
ALTER TABLE public.achats ADD COLUMN IF NOT EXISTS commande_achat_id uuid;
ALTER TABLE public.achats DROP CONSTRAINT IF EXISTS achats_commande_achat_id_fkey;
ALTER TABLE public.achats ADD CONSTRAINT achats_commande_achat_id_fkey
  FOREIGN KEY (commande_achat_id) REFERENCES public.achats(achat_id) ON DELETE RESTRICT;
ALTER TABLE public.achats DROP CONSTRAINT IF EXISTS achats_commande_ou_reception_check;
ALTER TABLE public.achats ADD CONSTRAINT achats_commande_ou_reception_check
  CHECK (NOT (est_commande AND commande_achat_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_achats_commande_achat_id
  ON public.achats (commande_achat_id) WHERE commande_achat_id IS NOT NULL;

-- Quantité commandée (commande) ou prévue (direct) ; déjà reçue avant cette réception,
-- figée à la validation (le bon de réception reste identique quand d'autres suivent).
ALTER TABLE public.achat_lignes ADD COLUMN IF NOT EXISTS quantite_commandee integer;
ALTER TABLE public.achat_lignes ADD COLUMN IF NOT EXISTS quantite_deja_recue integer;
ALTER TABLE public.achat_lignes DROP CONSTRAINT IF EXISTS achat_lignes_quantites_suivi_check;
ALTER TABLE public.achat_lignes ADD CONSTRAINT achat_lignes_quantites_suivi_check
  CHECK ((quantite_commandee IS NULL OR quantite_commandee >= 0)
     AND (quantite_deja_recue IS NULL OR quantite_deja_recue >= 0));

-- 2. Transitions de statut (ajouts seulement) ----------------------------------
CREATE OR REPLACE FUNCTION public.guard_achat_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE allowed boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.statut IS DISTINCT FROM NEW.statut THEN
    allowed := (OLD.statut, NEW.statut) IN (
      ('brouillon','commande'),
      ('brouillon','annule'),
      ('commande','recu'),
      ('commande','annule'),
      ('recu','paye'),
      -- 0147 : validation d'une réception enregistrée en brouillon.
      ('brouillon','recu')
    );
    IF NOT allowed THEN
      RAISE EXCEPTION 'Transition achat interdite: % -> %', OLD.statut, NEW.statut
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.trg_guard_statut_achats()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.statut IS NOT DISTINCT FROM OLD.statut THEN RETURN NEW; END IF;
  IF NEW.statut = 'annulee' AND OLD.statut <> 'cloturee' THEN RETURN NEW; END IF;
  IF (OLD.statut = 'brouillon'    AND NEW.statut = 'confirmee')
  OR (OLD.statut = 'confirmee'    AND NEW.statut = 'receptionnee')
  OR (OLD.statut = 'receptionnee' AND NEW.statut = 'cloturee')
  -- 0147 : réception validée, brouillon ou commande annulés.
  OR (OLD.statut = 'brouillon'    AND NEW.statut = 'recu')
  OR (OLD.statut = 'brouillon'    AND NEW.statut = 'annule')
  OR (OLD.statut = 'commande'     AND NEW.statut = 'annule') THEN
    RETURN NEW;
  END IF;
  PERFORM public._raise_bad_transition('achats', OLD.statut, NEW.statut);
  RETURN NEW;
END;
$$;

-- 3. Verrous : une réception validée et une commande déjà réceptionnée ne bougent plus.
CREATE OR REPLACE FUNCTION public._appro_commande_a_des_receptions(_commande_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.achats r
                  WHERE r.commande_achat_id = _commande_id AND r.statut IN ('recu','paye'));
$$;

CREATE OR REPLACE FUNCTION public._appro_guard_achats()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.est_commande AND EXISTS (SELECT 1 FROM public.achats r WHERE r.commande_achat_id = OLD.achat_id) THEN
      RAISE EXCEPTION 'Commande fournisseur % : des réceptions y sont rattachées, elle ne peut pas être supprimée', OLD.reference
        USING ERRCODE = 'P0001';
    END IF;
    IF OLD.commande_achat_id IS NOT NULL AND OLD.statut <> 'brouillon' THEN
      RAISE EXCEPTION 'Réception % validée : elle ne peut pas être supprimée', OLD.reference USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.est_commande IS DISTINCT FROM OLD.est_commande
     OR NEW.commande_achat_id IS DISTINCT FROM OLD.commande_achat_id AND OLD.statut <> 'brouillon' THEN
    RAISE EXCEPTION 'Approvisionnement % : la nature et la commande d''origine ne se modifient pas', OLD.reference
      USING ERRCODE = 'P0001';
  END IF;
  -- Réception validée : seul le passage au statut payé (et l'horodatage) reste possible.
  IF OLD.commande_achat_id IS NOT NULL AND OLD.statut IN ('recu','paye')
     AND (NEW.fournisseur_id IS DISTINCT FROM OLD.fournisseur_id
       OR NEW.depot_id IS DISTINCT FROM OLD.depot_id
       OR NEW.montant IS DISTINCT FROM OLD.montant
       OR NEW.total_quantite IS DISTINCT FROM OLD.total_quantite
       OR NEW.date_achat IS DISTINCT FROM OLD.date_achat) THEN
    RAISE EXCEPTION 'Réception % validée : elle ne peut plus être modifiée', OLD.reference USING ERRCODE = 'P0001';
  END IF;
  -- Commande déjà réceptionnée : fournisseur et dépôt figés.
  IF OLD.est_commande AND public._appro_commande_a_des_receptions(OLD.achat_id)
     AND (NEW.fournisseur_id IS DISTINCT FROM OLD.fournisseur_id OR NEW.depot_id IS DISTINCT FROM OLD.depot_id) THEN
    RAISE EXCEPTION 'Commande fournisseur % déjà réceptionnée : fournisseur et dépôt ne se modifient plus', OLD.reference
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appro_guard_achats ON public.achats;
CREATE TRIGGER trg_appro_guard_achats BEFORE UPDATE OR DELETE ON public.achats
  FOR EACH ROW EXECUTE FUNCTION public._appro_guard_achats();

CREATE OR REPLACE FUNCTION public._appro_guard_lignes()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_achat_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.achat_id ELSE NEW.achat_id END;
  a public.achats;
BEGIN
  SELECT * INTO a FROM public.achats WHERE achat_id = v_achat_id;
  IF NOT FOUND THEN  -- suppression en cascade de l'achat lui-même
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF a.commande_achat_id IS NOT NULL AND a.statut <> 'brouillon' THEN
    RAISE EXCEPTION 'Réception % validée : ses lignes ne peuvent plus être modifiées', a.reference USING ERRCODE = 'P0001';
  END IF;
  IF a.est_commande AND public._appro_commande_a_des_receptions(a.achat_id) THEN
    RAISE EXCEPTION 'Commande fournisseur % déjà réceptionnée : ses lignes ne peuvent plus être modifiées', a.reference
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_appro_guard_lignes ON public.achat_lignes;
CREATE TRIGGER trg_appro_guard_lignes BEFORE INSERT OR UPDATE OR DELETE ON public.achat_lignes
  FOR EACH ROW EXECUTE FUNCTION public._appro_guard_lignes();

-- 4. Contrôle des lignes saisies -------------------------------------------------
-- _mode : 'commande' (quantité > 0), 'direct' (quantité > 0), 'reception' (quantité >= 0).
CREATE OR REPLACE FUNCTION public._appro_controler_lignes(_lignes jsonb, _mode text)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE l jsonb; v_q numeric; v_p numeric; v_pu numeric; v_r numeric; i int := 0;
BEGIN
  IF _lignes IS NULL OR jsonb_typeof(_lignes) <> 'array' OR jsonb_array_length(_lignes) = 0 THEN
    RAISE EXCEPTION 'Ajoutez au moins une ligne produit' USING ERRCODE = 'P0001';
  END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(_lignes) LOOP
    i := i + 1;
    IF NULLIF(l->>'produit_id','') IS NULL THEN
      RAISE EXCEPTION 'Ligne % : sélectionnez un produit', i USING ERRCODE = 'P0001';
    END IF;
    v_q := COALESCE(NULLIF(l->>'quantite','')::numeric, 0);
    IF v_q < 0 THEN RAISE EXCEPTION 'Ligne % : quantité négative refusée (%)', i, v_q USING ERRCODE = 'P0001'; END IF;
    IF v_q <> trunc(v_q) THEN RAISE EXCEPTION 'Ligne % : quantité non entière refusée (%)', i, v_q USING ERRCODE = 'P0001'; END IF;
    IF _mode IN ('commande','direct') AND v_q = 0 THEN
      RAISE EXCEPTION 'Ligne % : la quantité doit être supérieure à 0', i USING ERRCODE = 'P0001';
    END IF;
    IF _mode = 'direct' AND NULLIF(l->>'quantite_commandee','') IS NOT NULL THEN
      v_p := (l->>'quantite_commandee')::numeric;
      IF v_p < 0 OR v_p <> trunc(v_p) THEN
        RAISE EXCEPTION 'Ligne % : quantité prévue invalide (%)', i, v_p USING ERRCODE = 'P0001';
      END IF;
    END IF;
    IF _mode <> 'reception' THEN
      v_pu := COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0);
      v_r := COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0);
      IF v_pu < 0 THEN RAISE EXCEPTION 'Ligne % : prix d''achat négatif refusé', i USING ERRCODE = 'P0001'; END IF;
      IF v_r < 0 OR v_r > 100 THEN RAISE EXCEPTION 'Ligne % : remise hors de 0 à 100 %%', i USING ERRCODE = 'P0001'; END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_lignes) x
              GROUP BY x->>'produit_id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Un même produit ne peut pas figurer deux fois' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._appro_exercice(_date date)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT exercice_id FROM public.exercices_comptables
      WHERE _date BETWEEN date_debut AND date_fin ORDER BY (statut = 'actif') DESC LIMIT 1),
    (SELECT exercice_id FROM public.exercices_comptables WHERE statut = 'actif' LIMIT 1));
$$;

-- 5. Commande fournisseur --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.creer_commande_fournisseur(_payload jsonb)
RETURNS public.achats LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.achats;
  l jsonb;
  v_fourn uuid := NULLIF(_payload->>'fournisseur_id','')::uuid;
  v_depot uuid := NULLIF(_payload->>'depot_id','')::uuid;
  v_date date := COALESCE(NULLIF(_payload->>'date_achat','')::date, current_date);
  v_idem text := NULLIF(_payload->>'idempotency_key','');
  v_total numeric := 0; v_qty int := 0; v_montant numeric; v_q int;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'achats.creer') THEN
    RAISE EXCEPTION 'Permission refusée : achats.creer' USING ERRCODE = '42501';
  END IF;
  IF v_idem IS NOT NULL THEN
    SELECT * INTO a FROM public.achats WHERE idempotency_key = v_idem;
    IF FOUND THEN RETURN a; END IF;
  END IF;
  IF v_fourn IS NULL OR NOT EXISTS (SELECT 1 FROM public.fournisseurs WHERE fournisseur_id = v_fourn) THEN
    RAISE EXCEPTION 'Sélectionnez un fournisseur' USING ERRCODE = 'P0001';
  END IF;
  IF v_depot IS NULL THEN RAISE EXCEPTION 'Le dépôt de destination est obligatoire' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._appro_controler_lignes(_payload->'lignes', 'commande');

  FOR l IN SELECT * FROM jsonb_array_elements(_payload->'lignes') LOOP
    v_q := (l->>'quantite')::numeric::int;
    v_total := v_total + ROUND(v_q * COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0)
      * (1 - COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0) / 100), 2);
    v_qty := v_qty + v_q;
  END LOOP;

  INSERT INTO public.achats(reference, est_commande, fournisseur_id, fournisseur_nom, libelle, montant, statut,
    date_achat, reference_fournisseur, notes, total_quantite, depot_id, exercice_id, created_by, created_by_nom,
    idempotency_key)
  SELECT public._next_ref('CF', 'public.achats'::regclass, 'reference'), true, v_fourn, f.raison_sociale,
    'Commande fournisseur', v_total, 'commande', v_date, NULLIF(_payload->>'reference_fournisseur',''),
    NULLIF(_payload->>'notes',''), v_qty, v_depot, public._appro_exercice(v_date), auth.uid(),
    COALESCE(auth.jwt()->'user_metadata'->>'nom_complet', auth.jwt()->>'email'), v_idem
  FROM public.fournisseurs f WHERE f.fournisseur_id = v_fourn
  RETURNING * INTO a;

  FOR l IN SELECT * FROM jsonb_array_elements(_payload->'lignes') LOOP
    v_q := (l->>'quantite')::numeric::int;
    v_montant := ROUND(v_q * COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0)
      * (1 - COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0) / 100), 2);
    INSERT INTO public.achat_lignes(achat_id, produit_id, reference_produit, designation, quantite,
      quantite_commandee, prix_unitaire, remise_pct, total_ligne)
    VALUES (a.achat_id, (l->>'produit_id')::uuid, NULLIF(l->>'reference_produit',''), COALESCE(l->>'designation',''),
      v_q, v_q, COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0),
      COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0), v_montant);
  END LOOP;
  RETURN a;
END;
$$;

CREATE OR REPLACE FUNCTION public.annuler_commande_fournisseur(_achat_id uuid)
RETURNS public.achats LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.achats;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'achats.modifier') THEN
    RAISE EXCEPTION 'Permission refusée : achats.modifier' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.achats WHERE achat_id = _achat_id FOR UPDATE;
  IF NOT FOUND OR NOT c.est_commande THEN RAISE EXCEPTION 'Commande fournisseur introuvable' USING ERRCODE = 'P0001'; END IF;
  IF c.statut <> 'commande' THEN
    RAISE EXCEPTION 'Commande fournisseur % : statut % , annulation impossible', c.reference, c.statut USING ERRCODE = 'P0001';
  END IF;
  IF public._appro_commande_a_des_receptions(c.achat_id) THEN
    RAISE EXCEPTION 'Commande fournisseur % déjà réceptionnée en partie : annulation impossible', c.reference
      USING ERRCODE = 'P0001';
  END IF;
  -- Les réceptions encore en brouillon sont annulées avec la commande (aucun stock n'a bougé).
  UPDATE public.achats SET statut = 'annule', updated_at = now()
   WHERE commande_achat_id = c.achat_id AND statut = 'brouillon';
  UPDATE public.achats SET statut = 'annule', updated_at = now() WHERE achat_id = c.achat_id RETURNING * INTO c;
  RETURN c;
END;
$$;

-- 6. Réception : brouillon puis validation ------------------------------------------
-- Validation : verrouille la réception (pas de double validation) et la commande (pas de
-- dépassement entre deux utilisateurs), fige commandé / déjà reçu, puis fait entrer en
-- stock la seule quantité reçue, dans le dépôt de destination.
CREATE OR REPLACE FUNCTION public._appro_valider_reception(_achat_id uuid)
RETURNS public.achats LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.achats; c public.achats; l record;
  v_cmd int; v_deja int; v_total int := 0; v_actuel numeric;
BEGIN
  SELECT * INTO a FROM public.achats WHERE achat_id = _achat_id FOR UPDATE;
  IF NOT FOUND OR a.est_commande THEN RAISE EXCEPTION 'Réception introuvable' USING ERRCODE = 'P0001'; END IF;
  IF a.statut <> 'brouillon' THEN
    RAISE EXCEPTION 'Réception % déjà traitée (statut %) : aucune nouvelle entrée en stock', a.reference, a.statut
      USING ERRCODE = 'P0001';
  END IF;
  IF a.depot_id IS NULL THEN RAISE EXCEPTION 'Le dépôt de destination est obligatoire' USING ERRCODE = 'P0001'; END IF;

  IF a.commande_achat_id IS NOT NULL THEN
    SELECT * INTO c FROM public.achats WHERE achat_id = a.commande_achat_id FOR UPDATE;
    IF NOT FOUND OR NOT c.est_commande OR c.statut <> 'commande' THEN
      RAISE EXCEPTION 'La commande fournisseur n''est plus ouverte : réception impossible' USING ERRCODE = 'P0001';
    END IF;
    FOR l IN SELECT * FROM public.achat_lignes WHERE achat_id = a.achat_id LOOP
      SELECT COALESCE(sum(cl.quantite), 0)::int INTO v_cmd
        FROM public.achat_lignes cl WHERE cl.achat_id = c.achat_id AND cl.produit_id = l.produit_id;
      IF v_cmd = 0 THEN
        RAISE EXCEPTION '% : produit absent de la commande %', l.designation, c.reference USING ERRCODE = 'P0001';
      END IF;
      SELECT COALESCE(sum(rl.quantite), 0)::int INTO v_deja
        FROM public.achat_lignes rl JOIN public.achats r ON r.achat_id = rl.achat_id
       WHERE r.commande_achat_id = c.achat_id AND r.statut IN ('recu','paye') AND rl.produit_id = l.produit_id;
      IF v_deja + l.quantite > v_cmd THEN
        RAISE EXCEPTION '% : la réception dépasse la commande (commandé %, déjà reçu %, reçu aujourd''hui %, reste %)',
          l.designation, v_cmd, v_deja, l.quantite, v_cmd - v_deja USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.achat_lignes SET quantite_commandee = v_cmd, quantite_deja_recue = v_deja
       WHERE ligne_id = l.ligne_id;
    END LOOP;
  ELSE
    UPDATE public.achat_lignes SET quantite_deja_recue = 0 WHERE achat_id = a.achat_id;
  END IF;

  FOR l IN SELECT * FROM public.achat_lignes WHERE achat_id = a.achat_id LOOP
    IF l.quantite < 0 THEN RAISE EXCEPTION '% : quantité négative refusée', l.designation USING ERRCODE = 'P0001'; END IF;
    v_total := v_total + l.quantite::int;
  END LOOP;
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'Saisissez au moins une quantité reçue supérieure à 0' USING ERRCODE = 'P0001';
  END IF;

  FOR l IN SELECT * FROM public.achat_lignes WHERE achat_id = a.achat_id AND produit_id IS NOT NULL AND quantite > 0 LOOP
    INSERT INTO public.stocks_depots(produit_id, depot_id, quantite) VALUES (l.produit_id, a.depot_id, 0)
      ON CONFLICT (produit_id, depot_id) DO NOTHING;
    SELECT quantite INTO v_actuel FROM public.stocks_depots
     WHERE produit_id = l.produit_id AND depot_id = a.depot_id FOR UPDATE;
    PERFORM public.ajuster_stock_depot(l.produit_id, a.depot_id, (COALESCE(v_actuel, 0) + l.quantite)::numeric,
      'Approvisionnement ' || a.reference);
  END LOOP;

  UPDATE public.achats SET statut = 'recu', updated_at = now() WHERE achat_id = a.achat_id RETURNING * INTO a;
  RETURN a;
END;
$$;

-- Enregistre (ou remplace, tant qu'elle est en brouillon) une réception ; la valide si
-- valider = true. Avec commande_achat_id : fournisseur, désignations, prix et remises
-- viennent de la commande (jamais de la saisie) ; les lignes à 0 ne sont pas gardées.
CREATE OR REPLACE FUNCTION public.enregistrer_reception(_payload jsonb)
RETURNS public.achats LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.achats; c public.achats; l jsonb; cl public.achat_lignes;
  v_id uuid := NULLIF(_payload->>'achat_id','')::uuid;
  v_cmd uuid := NULLIF(_payload->>'commande_achat_id','')::uuid;
  v_fourn uuid := NULLIF(_payload->>'fournisseur_id','')::uuid;
  v_depot uuid := NULLIF(_payload->>'depot_id','')::uuid;
  v_date date := COALESCE(NULLIF(_payload->>'date_achat','')::date, current_date);
  v_idem text := NULLIF(_payload->>'idempotency_key','');
  v_valider boolean := COALESCE((_payload->>'valider')::boolean, false);
  v_q int; v_prevue int; v_montant numeric; v_total numeric := 0; v_qty int := 0;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'achats.creer') THEN
    RAISE EXCEPTION 'Permission refusée : achats.creer' USING ERRCODE = '42501';
  END IF;
  IF v_id IS NULL AND v_idem IS NOT NULL THEN
    SELECT * INTO a FROM public.achats WHERE idempotency_key = v_idem;
    IF FOUND THEN RETURN a; END IF;
  END IF;

  IF v_cmd IS NOT NULL THEN
    SELECT * INTO c FROM public.achats WHERE achat_id = v_cmd FOR UPDATE;
    IF NOT FOUND OR NOT c.est_commande THEN RAISE EXCEPTION 'Commande fournisseur introuvable' USING ERRCODE = 'P0001'; END IF;
    IF c.statut <> 'commande' THEN
      RAISE EXCEPTION 'Commande fournisseur % : statut %, réception impossible', c.reference, c.statut USING ERRCODE = 'P0001';
    END IF;
    v_fourn := c.fournisseur_id;
    v_depot := COALESCE(v_depot, c.depot_id);
    PERFORM public._appro_controler_lignes(_payload->'lignes', 'reception');
  ELSE
    IF v_fourn IS NULL OR NOT EXISTS (SELECT 1 FROM public.fournisseurs WHERE fournisseur_id = v_fourn) THEN
      RAISE EXCEPTION 'Sélectionnez un fournisseur' USING ERRCODE = 'P0001';
    END IF;
    PERFORM public._appro_controler_lignes(_payload->'lignes', 'direct');
  END IF;
  IF v_depot IS NULL THEN RAISE EXCEPTION 'Le dépôt de destination est obligatoire' USING ERRCODE = 'P0001'; END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO a FROM public.achats WHERE achat_id = v_id FOR UPDATE;
    IF NOT FOUND OR a.est_commande THEN RAISE EXCEPTION 'Réception introuvable' USING ERRCODE = 'P0001'; END IF;
    IF a.statut <> 'brouillon' THEN
      RAISE EXCEPTION 'Réception % déjà validée : elle ne peut plus être modifiée', a.reference USING ERRCODE = 'P0001';
    END IF;
    IF a.commande_achat_id IS DISTINCT FROM v_cmd THEN
      RAISE EXCEPTION 'Réception % : la commande d''origine ne se modifie pas', a.reference USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM public.achat_lignes WHERE achat_id = a.achat_id;
    UPDATE public.achats SET fournisseur_id = v_fourn,
        fournisseur_nom = (SELECT raison_sociale FROM public.fournisseurs WHERE fournisseur_id = v_fourn),
        depot_id = v_depot, date_achat = v_date, exercice_id = public._appro_exercice(v_date),
        reference_fournisseur = NULLIF(_payload->>'reference_fournisseur',''), notes = NULLIF(_payload->>'notes',''),
        updated_at = now()
      WHERE achat_id = a.achat_id RETURNING * INTO a;
  ELSE
    INSERT INTO public.achats(fournisseur_id, fournisseur_nom, libelle, montant, statut, date_achat,
      reference_fournisseur, notes, total_quantite, depot_id, exercice_id, created_by, created_by_nom,
      idempotency_key, commande_achat_id)
    SELECT v_fourn, f.raison_sociale, 'Approvisionnement', 0, 'brouillon', v_date,
      NULLIF(_payload->>'reference_fournisseur',''), NULLIF(_payload->>'notes',''), 0, v_depot,
      public._appro_exercice(v_date), auth.uid(),
      COALESCE(auth.jwt()->'user_metadata'->>'nom_complet', auth.jwt()->>'email'), v_idem, v_cmd
    FROM public.fournisseurs f WHERE f.fournisseur_id = v_fourn
    RETURNING * INTO a;
  END IF;

  FOR l IN SELECT * FROM jsonb_array_elements(_payload->'lignes') LOOP
    v_q := COALESCE(NULLIF(l->>'quantite','')::numeric, 0)::int;
    IF v_cmd IS NOT NULL THEN
      SELECT * INTO cl FROM public.achat_lignes
       WHERE achat_id = v_cmd AND produit_id = (l->>'produit_id')::uuid LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Produit absent de la commande %', c.reference USING ERRCODE = 'P0001';
      END IF;
      CONTINUE WHEN v_q = 0;
      v_montant := ROUND(v_q * cl.prix_unitaire * (1 - cl.remise_pct / 100), 2);
      INSERT INTO public.achat_lignes(achat_id, produit_id, reference_produit, designation, quantite,
        quantite_commandee, prix_unitaire, remise_pct, total_ligne)
      VALUES (a.achat_id, cl.produit_id, cl.reference_produit, cl.designation, v_q,
        cl.quantite::int, cl.prix_unitaire, cl.remise_pct, v_montant);
    ELSE
      v_prevue := COALESCE(NULLIF(l->>'quantite_commandee','')::numeric, v_q)::int;
      v_montant := ROUND(v_q * COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0)
        * (1 - COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0) / 100), 2);
      INSERT INTO public.achat_lignes(achat_id, produit_id, reference_produit, designation, quantite,
        quantite_commandee, prix_unitaire, remise_pct, total_ligne)
      VALUES (a.achat_id, (l->>'produit_id')::uuid, NULLIF(l->>'reference_produit',''), COALESCE(l->>'designation',''),
        v_q, v_prevue, COALESCE(NULLIF(l->>'prix_unitaire','')::numeric, 0),
        COALESCE(NULLIF(l->>'remise_pct','')::numeric, 0), v_montant);
    END IF;
    v_total := v_total + v_montant;
    v_qty := v_qty + v_q;
  END LOOP;
  IF v_qty <= 0 THEN
    RAISE EXCEPTION 'Saisissez au moins une quantité reçue supérieure à 0' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.achats SET montant = v_total, total_quantite = v_qty WHERE achat_id = a.achat_id RETURNING * INTO a;
  IF v_valider THEN
    a := public._appro_valider_reception(a.achat_id);
  END IF;
  RETURN a;
END;
$$;

CREATE OR REPLACE FUNCTION public.valider_reception(_achat_id uuid)
RETURNS public.achats LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'achats.creer') THEN
    RAISE EXCEPTION 'Permission refusée : achats.creer' USING ERRCODE = '42501';
  END IF;
  RETURN public._appro_valider_reception(_achat_id);
END;
$$;

-- 7. Suivi (vues aux droits de l'appelant : la RLS d'achats s'applique) -------------
-- Seules les réceptions validées (recu, paye) comptent : jamais les brouillons ni les annulées.
CREATE OR REPLACE VIEW public.v_commande_fournisseur_lignes WITH (security_invoker = true) AS
SELECT cl.achat_id AS commande_achat_id,
       cl.ligne_id,
       cl.produit_id,
       cl.reference_produit,
       cl.designation,
       cl.prix_unitaire,
       cl.remise_pct,
       cl.quantite::int AS quantite_commandee,
       COALESCE(r.recue, 0)::int AS quantite_recue,
       GREATEST(cl.quantite::int - COALESCE(r.recue, 0)::int, 0) AS reste_a_recevoir
FROM public.achat_lignes cl
JOIN public.achats c ON c.achat_id = cl.achat_id AND c.est_commande
LEFT JOIN LATERAL (
  SELECT sum(rl.quantite) AS recue
  FROM public.achat_lignes rl JOIN public.achats ra ON ra.achat_id = rl.achat_id
  WHERE ra.commande_achat_id = c.achat_id AND ra.statut IN ('recu','paye') AND rl.produit_id = cl.produit_id
) r ON true;

CREATE OR REPLACE VIEW public.v_commandes_fournisseurs_suivi WITH (security_invoker = true) AS
SELECT c.achat_id,
       c.reference,
       c.date_achat,
       c.fournisseur_id,
       c.fournisseur_nom,
       c.depot_id,
       c.statut,
       c.montant,
       c.reference_fournisseur,
       COALESCE(sum(v.quantite_commandee), 0)::int AS quantite_commandee,
       COALESCE(sum(v.quantite_recue), 0)::int AS quantite_recue,
       COALESCE(sum(v.reste_a_recevoir), 0)::int AS reste_a_recevoir,
       CASE WHEN COALESCE(sum(v.quantite_recue), 0) = 0 THEN 'en_attente'
            WHEN COALESCE(sum(v.reste_a_recevoir), 0) = 0 THEN 'complete'
            ELSE 'partielle' END AS etat_reception,
       (SELECT count(*) FROM public.achats r
         WHERE r.commande_achat_id = c.achat_id AND r.statut IN ('recu','paye'))::int AS nb_receptions
FROM public.achats c
LEFT JOIN public.v_commande_fournisseur_lignes v ON v.commande_achat_id = c.achat_id
WHERE c.est_commande
GROUP BY c.achat_id;

-- 8. Droits ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.creer_commande_fournisseur(jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.annuler_commande_fournisseur(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.enregistrer_reception(jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.valider_reception(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public._appro_valider_reception(uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._appro_commande_a_des_receptions(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public._appro_exercice(date) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._appro_controler_lignes(jsonb, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.creer_commande_fournisseur(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.annuler_commande_fournisseur(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.enregistrer_reception(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.valider_reception(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public._appro_commande_a_des_receptions(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public._appro_controler_lignes(jsonb, text) TO authenticated;
REVOKE ALL ON public.v_commande_fournisseur_lignes FROM anon;
REVOKE ALL ON public.v_commandes_fournisseurs_suivi FROM anon;
GRANT SELECT ON public.v_commande_fournisseur_lignes TO authenticated;
GRANT SELECT ON public.v_commandes_fournisseurs_suivi TO authenticated;
