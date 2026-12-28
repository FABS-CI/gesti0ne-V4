-- 0150_exercices_achats_recloture_creation
-- Module Exercice (audit du 23/12/2026, corrigé le 28/12/2026).
--
-- 1. ACHATS : l'application enregistre les approvisionnements au statut « recu », mais
--    l'écriture (601 / 401) n'était créée que pour confirme, receptionne et paye. Ces achats
--    manquaient au journal, à la balance, aux contrôles et aux reports de clôture.
--    RATTRAPAGE : les achats « recu » déjà enregistrés reçoivent leur écriture, à la date de
--    l'achat, SAUF si l'exercice est clôturé. AVANT D'APPLIQUER : si des achats ont été saisis
--    à la main dans le journal, les neutraliser ensuite, sinon ils comptent deux fois.
-- 2. RÉOUVERTURE : un exercice rouvert se clôture de nouveau, sans changer l'exercice en
--    cours ni toucher aux reports d'un exercice suivant déjà clôturé.
-- 3. CRÉATION / ACTIVATION : compta_creer_exercice, compta_activer_exercice.
-- 4. MODIFICATION : compta_modifier_exercice remplace l'écriture directe dans la table, qui
--    acceptait trous, chevauchements et « clôturé » sans aucun contrôle.
--    Créer, activer et modifier : Super Administrateur uniquement.
-- Rejouable. Aucune suppression de données.

-- ─── 1. Rattachement des pièces à l'exercice de leur date ───────────────────
CREATE OR REPLACE FUNCTION public.trg_ecritures_no_modif_ancienne()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public._compta_contexte_technique() OR public._compta_maj_contrepassation_seule(OLD, NEW) THEN
    RETURN NEW;
  END IF;
  IF public._compta_exercice_clos(OLD.exercice_id) OR public._compta_exercice_clos(NEW.exercice_id) THEN
    RAISE EXCEPTION 'Modification interdite : l''écriture % appartient à un exercice clôturé',
      OLD.reference USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Changement de dates d'un exercice : seul le rattachement de l'écriture change.
  IF current_setting('compta.rattachement', true) = 'on'
     AND to_jsonb(NEW) - 'exercice_id' - 'updated_at' = to_jsonb(OLD) - 'exercice_id' - 'updated_at' THEN
    RETURN NEW;
  END IF;
  IF OLD.created_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'Modification interdite : l''écriture % a plus de 24 h (la contre-passer)',
      OLD.reference USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- Rattache à l'exercice les pièces datées de sa période dont le rattachement actuel est faux
-- (vide, ou exercice qui ne couvre pas la date). Ne sort jamais une pièce d'un exercice clôturé.
-- Les bulletins de paie gardent le leur : leur écriture suit sa propre date.
CREATE OR REPLACE FUNCTION public._compta_rattacher_pieces(p_exercice_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x public.exercices_comptables%ROWTYPE; t record; v_n int; v_total int := 0;
BEGIN
  SELECT * INTO x FROM public.exercices_comptables WHERE exercice_id = p_exercice_id;
  IF NOT FOUND OR x.statut IN ('cloture', 'archive') THEN RETURN 0; END IF;
  PERFORM set_config('compta.rattachement', 'on', true);
  FOR t IN
    SELECT v.tbl, v.col FROM (VALUES
      ('ecritures_comptables', 'date_ecriture'), ('commandes', 'date_commande'),
      ('factures', 'date_facture'), ('paiements', 'date_paiement'), ('achats', 'date_achat'),
      ('paiements_achats', 'date_paiement'), -- table créée par 0151
      ('transactions', 'date_transaction'), ('retours', 'date_retour'),
      ('remboursements_clients', 'date_remboursement'), ('bons_livraison', 'date_bon'),
      ('specimens', 'date_envoi'), ('incidents', 'date_incident'), ('inventaires', 'date_inventaire')
    ) AS v(tbl, col)
     WHERE (SELECT count(*) FROM information_schema.columns c
              JOIN information_schema.tables b USING (table_schema, table_name)
             WHERE c.table_schema = 'public' AND c.table_name = v.tbl AND b.table_type = 'BASE TABLE'
               AND c.column_name IN (v.col, 'exercice_id')) = 2
  LOOP
    EXECUTE format(
      'UPDATE public.%1$I d SET exercice_id = $1
        WHERE d.%2$I::date BETWEEN $2 AND $3
          AND d.exercice_id IS DISTINCT FROM $1
          AND NOT EXISTS (SELECT 1 FROM public.exercices_comptables e
                           WHERE e.exercice_id = d.exercice_id
                             AND (e.statut IN (''cloture'', ''archive'')
                                  OR d.%2$I::date BETWEEN e.date_debut AND e.date_fin))',
      t.tbl, t.col) USING x.exercice_id, x.date_debut, x.date_fin;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END LOOP;
  PERFORM set_config('compta.rattachement', '', true);
  RETURN v_total;
END $$;
REVOKE ALL ON FUNCTION public._compta_rattacher_pieces(uuid) FROM public, anon, authenticated;

-- ─── 2. Achats reçus : écriture comptable ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.generate_ecriture_achat(_achat_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a RECORD; v_piece text; v_ecriture_id uuid; v_journal uuid;
BEGIN
  SELECT * INTO a FROM public.achats WHERE achat_id = _achat_id;
  IF NOT FOUND OR a.statut NOT IN ('confirme','recu','receptionne','paye') OR coalesce(a.montant,0) = 0 THEN RETURN NULL; END IF;
  v_piece := 'ACH:' || a.achat_id::text;
  SELECT ecriture_id INTO v_ecriture_id FROM public.ecritures_comptables WHERE piece_ref = v_piece;
  IF v_ecriture_id IS NOT NULL THEN RETURN v_ecriture_id; END IF;
  v_journal := public._journal_id('ACH');
  INSERT INTO public.ecritures_comptables
    (reference, journal_id, journal, date_ecriture, libelle, montant, statut, piece_ref, exercice_id)
  VALUES (a.reference, v_journal, 'ACH', a.date_achat,
     'Achat ' || a.reference || ' - ' || coalesce(a.fournisseur_nom,''),
     a.montant, 'valide', v_piece, coalesce(public._resolve_exercice_id(a.date_achat), a.exercice_id))
  RETURNING ecriture_id INTO v_ecriture_id;
  INSERT INTO public.ecriture_lignes (ecriture_id, numero_compte, compte, compte_libelle, libelle, debit, credit) VALUES
    (v_ecriture_id, '601', '601', 'Achats de marchandises', 'Achat ' || a.reference,           a.montant, 0),
    (v_ecriture_id, '401', '401', 'Fournisseurs',           'Dette ' || coalesce(a.fournisseur_nom,''), 0, a.montant);
  RETURN v_ecriture_id;
END; $$;
REVOKE ALL ON FUNCTION public.generate_ecriture_achat(uuid) FROM public, anon, authenticated;

-- Une date d'achat corrigée déplace aussi l'écriture (contre-passation puis nouvelle écriture).
CREATE OR REPLACE FUNCTION public._trg_achat_ecriture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._delete_ecriture_piece('ACH:' || OLD.achat_id::text);
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.statut IN ('confirme','recu','receptionne','paye') THEN PERFORM public.generate_ecriture_achat(NEW.achat_id); END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.statut IN ('confirme','recu','receptionne','paye') AND coalesce(OLD.statut,'') NOT IN ('confirme','recu','receptionne','paye') THEN
      PERFORM public.generate_ecriture_achat(NEW.achat_id);
    ELSIF NEW.statut NOT IN ('confirme','recu','receptionne','paye') AND coalesce(OLD.statut,'') IN ('confirme','recu','receptionne','paye') THEN
      PERFORM public._delete_ecriture_piece('ACH:' || NEW.achat_id::text);
    ELSIF (NEW.montant IS DISTINCT FROM OLD.montant OR NEW.date_achat IS DISTINCT FROM OLD.date_achat) AND NEW.statut IN ('confirme','recu','receptionne','paye') THEN
      PERFORM public._delete_ecriture_piece('ACH:' || NEW.achat_id::text);
      PERFORM public.generate_ecriture_achat(NEW.achat_id);
    END IF;
  END IF;
  RETURN NEW;
END; $$;

-- ─── 3. Clôture : achats reçus compris, exercice rouvert refermable ─────────
CREATE OR REPLACE FUNCTION public._compta_cloture_controles(p_exercice_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  x public.exercices_comptables%ROWTYPE;
  v_suiv public.exercices_comptables%ROWTYPE;
  b jsonb := '[]'::jsonb;
  n bigint;
  v_suivant_ok boolean := true;
  v_totaux record;
  v_dus numeric;
BEGIN
  SELECT * INTO x FROM public.exercices_comptables WHERE exercice_id = p_exercice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable'; END IF;

  IF x.statut IN ('cloture', 'archive') THEN
    b := b || jsonb_build_object('code', 'deja_cloture', 'severite', 'error', 'nombre', 1,
      'message', 'Cet exercice est déjà clôturé.');
  END IF;
  IF x.date_fin >= current_date THEN
    b := b || jsonb_build_object('code', 'exercice_non_termine', 'severite', 'error', 'nombre', 1,
      'message', format('L''exercice n''est pas terminé : il se termine le %s.', to_char(x.date_fin, 'DD/MM/YYYY')));
  END IF;

  SELECT count(*) INTO n FROM public.exercices_comptables
   WHERE date_fin < x.date_debut AND statut NOT IN ('cloture', 'archive');
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'precedent_ouvert', 'severite', 'error', 'nombre', n,
      'message', format('%s exercice(s) antérieur(s) non clôturé(s) : clôturez-les d''abord.', n));
  END IF;

  -- Écritures de la période (paires neutralisées exclues).
  SELECT count(*) INTO n FROM (
    SELECT e.ecriture_id
      FROM public.ecritures_comptables e
      LEFT JOIN public.ecriture_lignes l ON l.ecriture_id = e.ecriture_id
     WHERE e.date_ecriture BETWEEN x.date_debut AND x.date_fin
       AND e.contrepassee_le IS NULL AND e.contrepassation_de IS NULL
     GROUP BY e.ecriture_id
    HAVING abs(coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0)) > 0.01 OR count(l.ligne_id) = 0
  ) d;
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'ecritures_desequilibrees', 'severite', 'error', 'nombre', n,
      'message', format('%s écriture(s) déséquilibrée(s) ou sans lignes : neutralisez-les puis ressaisissez-les (Audit comptable).', n));
  END IF;

  SELECT count(*) INTO n FROM public.ecritures_comptables e
   WHERE (e.date_ecriture BETWEEN x.date_debut AND x.date_fin
          AND e.exercice_id IS DISTINCT FROM x.exercice_id)
      OR (e.exercice_id = x.exercice_id
          AND (e.date_ecriture IS NULL OR e.date_ecriture NOT BETWEEN x.date_debut AND x.date_fin));
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'ecritures_hors_exercice', 'severite', 'error', 'nombre', n,
      'message', format('%s écriture(s) dont la date ne correspond pas à l''exercice rattaché : elles échapperaient au verrou de clôture.', n));
  END IF;

  -- Pièces de la période sans écriture active.
  SELECT count(*) INTO n FROM (
    SELECT 'FACT:' || f.facture_id::text AS p FROM public.factures f
     WHERE f.date_facture BETWEEN x.date_debut AND x.date_fin
       AND f.statut IS DISTINCT FROM 'annulee' AND coalesce(f.montant_total, 0) <> 0
    UNION ALL
    SELECT 'PAI:' || p.paiement_id::text FROM public.paiements p
     WHERE p.date_paiement BETWEEN x.date_debut AND x.date_fin
       AND p.statut = 'valide' AND coalesce(p.montant, 0) <> 0
    UNION ALL
    SELECT 'ACH:' || a.achat_id::text FROM public.achats a
     WHERE a.date_achat BETWEEN x.date_debut AND x.date_fin
       AND a.statut IN ('confirme', 'recu', 'receptionne', 'paye') AND coalesce(a.montant, 0) <> 0
  ) pieces
   WHERE NOT EXISTS (SELECT 1 FROM public.ecritures_comptables e
                      WHERE e.piece_ref = pieces.p
                        AND e.contrepassee_le IS NULL AND e.contrepassation_de IS NULL);
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'pieces_non_comptabilisees', 'severite', 'error', 'nombre', n,
      'message', format('%s pièce(s) validée(s) de l''exercice sans écriture comptable (factures, paiements, achats).', n));
  END IF;

  SELECT count(*) INTO n FROM public.ecritures_comptables e
   WHERE e.date_ecriture BETWEEN x.date_debut AND x.date_fin
     AND NOT public._compta_statut_valide(e.statut)
     AND e.contrepassee_le IS NULL AND e.contrepassation_de IS NULL;
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'ecritures_brouillon', 'severite', 'warning', 'nombre', n,
      'message', format('%s écriture(s) équilibrée(s) au statut brouillon : déjà comptées dans la balance, elles deviendront définitives.', n));
  END IF;

  SELECT count(*) INTO n FROM public.soldes_ouverture_clients s
   WHERE s.exercice_id = x.exercice_id AND s.montant <> 0
     AND EXISTS (SELECT 1 FROM public.factures f
                  WHERE f.client_id = s.client_id AND f.date_facture < x.date_debut);
  IF n > 0 THEN
    b := b || jsonb_build_object('code', 'soldes_ouverture_doublons', 'severite', 'warning', 'nombre', n,
      'message', format('%s solde(s) d''ouverture client(s) font peut-être double emploi avec des factures antérieures (Audit comptable).', n));
  END IF;

  -- Exercice suivant : contigu, sinon créé à la clôture.
  SELECT * INTO v_suiv FROM public.exercices_comptables WHERE date_debut = x.date_fin + 1 LIMIT 1;
  IF v_suiv.exercice_id IS NULL AND EXISTS (SELECT 1 FROM public.exercices_comptables
                                         WHERE date_debut > x.date_fin) THEN
    v_suivant_ok := false;
    b := b || jsonb_build_object('code', 'exercice_suivant_non_contigu', 'severite', 'error', 'nombre', 1,
      'message', format('Aucun exercice ne commence le %s, mais un exercice plus tardif existe : corrigez les dates.',
                        to_char(x.date_fin + 1, 'DD/MM/YYYY')));
  ELSIF v_suiv.exercice_id IS NULL THEN
    b := b || jsonb_build_object('code', 'exercice_suivant_cree', 'severite', 'warning', 'nombre', 1,
      'message', format('L''exercice suivant (%s → %s) n''existe pas : il sera créé.',
                        to_char(x.date_fin + 1, 'DD/MM/YYYY'),
                        to_char((x.date_fin + 1 + interval '1 year' - interval '1 day')::date, 'DD/MM/YYYY')));
  END IF;

  -- Suivant déjà clôturé (réouverture d'un ancien exercice) : ses soldes d'ouverture sont figés.
  IF v_suiv.statut IN ('cloture', 'archive') THEN
    b := b || jsonb_build_object('code', 'exercice_suivant_clos', 'severite', 'warning', 'nombre', 1,
      'message', format('L''exercice suivant (%s) est déjà clôturé : ses soldes d''ouverture fournisseurs ne seront pas recalculés.',
                        coalesce(v_suiv.code, v_suiv.libelle)));
  ELSE
    SELECT count(*), coalesce(sum(a.montant), 0) INTO n, v_dus FROM public.achats a
     WHERE a.fournisseur_id IS NOT NULL AND a.date_achat <= x.date_fin
       AND a.statut IN ('confirme', 'recu', 'receptionne') AND coalesce(a.montant, 0) <> 0;
    IF n > 0 THEN
      b := b || jsonb_build_object('code', 'achats_non_payes', 'severite', 'warning', 'nombre', n,
        'message', format('%s achat(s) non marqué(s) payé(s), pour %s FCFA : ils seront reportés comme dettes fournisseurs.',
                          n, round(v_dus)));
    END IF;
  END IF;

  SELECT coalesce(sum(l.debit), 0) AS d, coalesce(sum(l.credit), 0) AS c,
         coalesce(sum(CASE WHEN left(l.numero_compte, 1) = '7' THEN l.credit - l.debit END), 0) AS produits,
         coalesce(sum(CASE WHEN left(l.numero_compte, 1) = '6' THEN l.debit - l.credit END), 0) AS charges,
         coalesce(sum(CASE WHEN left(l.numero_compte, 1) IN ('6', '7', '8') THEN l.credit - l.debit END), 0) AS resultat,
         count(DISTINCT e.ecriture_id) AS nb
    INTO v_totaux
    FROM public.ecritures_comptables e
    JOIN public.ecriture_lignes l ON l.ecriture_id = e.ecriture_id
   WHERE e.date_ecriture BETWEEN x.date_debut AND x.date_fin;

  RETURN jsonb_build_object(
    'exercice', jsonb_build_object('exercice_id', x.exercice_id, 'code', coalesce(x.code, x.libelle),
                                   'date_debut', x.date_debut, 'date_fin', x.date_fin, 'statut', x.statut),
    'exercice_suivant', CASE WHEN v_suiv.exercice_id IS NOT NULL THEN
        jsonb_build_object('exercice_id', v_suiv.exercice_id, 'code', coalesce(v_suiv.code, v_suiv.libelle), 'a_creer', false)
      WHEN v_suivant_ok THEN
        jsonb_build_object('exercice_id', NULL, 'code', public._compta_libelle_suivant(x), 'a_creer', true)
      END,
    'comptes', jsonb_build_object(
      'nb_ecritures', v_totaux.nb,
      'total_debit', round(v_totaux.d, 2), 'total_credit', round(v_totaux.c, 2),
      'produits', round(v_totaux.produits, 2), 'charges', round(v_totaux.charges, 2),
      'resultat', round(v_totaux.resultat, 2)),
    'blocages', b,
    -- Seule la clôture de l'exercice en cours fait passer au suivant.
    'activation_suivant_possible', coalesce(v_suiv.statut, '') NOT IN ('cloture', 'archive')
      AND (x.is_actif OR NOT EXISTS (SELECT 1 FROM public.exercices_comptables WHERE is_actif)),
    'peut_cloturer', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b) j WHERE j ->> 'severite' = 'error')
  );
END $$;
REVOKE ALL ON FUNCTION public._compta_cloture_controles(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.executer_cloture_exercice(_exercice_id uuid, _activer_suivant boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  x public.exercices_comptables%ROWTYPE;
  v_ctrl jsonb;
  v_cible uuid;
  v_cree boolean := false;
  v_nb_fours int := 0;
  v_montant_fours numeric := 0;
  v_erreurs text;
  v_activer boolean;
  v_cible_close boolean := false;
  v_reports jsonb := '{}'::jsonb;
  v_anciens jsonb;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'exercices.cloturer') THEN
    RAISE EXCEPTION 'Permission refusée : exercices.cloturer' USING ERRCODE = '42501';
  END IF;
  -- Verrou : deux clôtures simultanées du même exercice sont sérialisées.
  SELECT * INTO x FROM public.exercices_comptables WHERE exercice_id = _exercice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable'; END IF;

  v_ctrl := public._compta_cloture_controles(_exercice_id);
  IF NOT (v_ctrl ->> 'peut_cloturer')::boolean THEN
    SELECT string_agg(j ->> 'message', ' ') INTO v_erreurs
      FROM jsonb_array_elements(v_ctrl -> 'blocages') j WHERE j ->> 'severite' = 'error';
    RAISE EXCEPTION 'Clôture refusée : %', v_erreurs USING ERRCODE = 'check_violation';
  END IF;

  -- Exercice rouvert puis refermé : l'exercice en cours ne change pas.
  v_activer := _activer_suivant AND (v_ctrl ->> 'activation_suivant_possible')::boolean;

  v_cible := nullif(v_ctrl #>> '{exercice_suivant,exercice_id}', '')::uuid;
  IF v_cible IS NULL THEN
    INSERT INTO public.exercices_comptables (libelle, code, date_debut, date_fin, statut, is_actif)
    VALUES (v_ctrl #>> '{exercice_suivant,code}', v_ctrl #>> '{exercice_suivant,code}',
            x.date_fin + 1, (x.date_fin + 1 + interval '1 year' - interval '1 day')::date,
            CASE WHEN v_activer THEN 'actif' ELSE 'preparation' END, false)
    RETURNING exercice_id INTO v_cible;
    v_cree := true;
    PERFORM public._compta_rattacher_pieces(v_cible);
  END IF;
  v_cible_close := public._compta_exercice_clos(v_cible);

  -- Fournisseurs : achats confirmés non payés à la date de clôture (tous exercices),
  -- reportés sur l'exercice suivant, dont le solde se calcule à partir de ce report.
  -- Clients : aucun report (l'état de compte reprend toutes les factures).
  IF NOT v_cible_close THEN
    WITH dus AS (
      SELECT a.fournisseur_id, sum(a.montant) AS montant
        FROM public.achats a
       WHERE a.fournisseur_id IS NOT NULL AND a.date_achat <= x.date_fin
         AND a.statut IN ('confirme', 'recu', 'receptionne')
       GROUP BY a.fournisseur_id
      HAVING sum(a.montant) <> 0
    ), maj AS (
      -- Clôture après réouverture : le report est recalculé, pas ajouté une seconde fois.
      UPDATE public.soldes_ouverture_fournisseurs s SET montant = dus.montant, updated_at = now()
        FROM dus WHERE s.fournisseur_id = dus.fournisseur_id AND s.exercice_id = v_cible
    ), ins AS (
      INSERT INTO public.soldes_ouverture_fournisseurs (fournisseur_id, exercice_id, montant)
      SELECT dus.fournisseur_id, v_cible, dus.montant FROM dus
       WHERE NOT EXISTS (SELECT 1 FROM public.soldes_ouverture_fournisseurs s
                          WHERE s.fournisseur_id = dus.fournisseur_id AND s.exercice_id = v_cible)
    )
    SELECT count(*), coalesce(sum(montant), 0), coalesce(jsonb_object_agg(fournisseur_id, montant), '{}'::jsonb)
      INTO v_nb_fours, v_montant_fours, v_reports FROM dus;

    -- Fournisseur reporté par la clôture précédente et réglé depuis : son report tombe à zéro.
    -- Un solde corrigé à la main entre-temps (montant différent) n'est pas touché.
    SELECT j.details -> 'reports_fournisseurs' INTO v_anciens
      FROM public.exercice_cloture_journal j
     WHERE j.exercice_source_id = _exercice_id AND j.exercice_cible_id = v_cible
       AND j.details ? 'reports_fournisseurs'
     ORDER BY j.date_cloture DESC LIMIT 1;
    IF jsonb_typeof(v_anciens) = 'object' THEN
      UPDATE public.soldes_ouverture_fournisseurs s SET montant = 0, updated_at = now()
       WHERE s.exercice_id = v_cible
         AND v_anciens ? s.fournisseur_id::text AND NOT v_reports ? s.fournisseur_id::text
         AND s.montant = (v_anciens ->> s.fournisseur_id::text)::numeric;
    END IF;
  END IF;

  UPDATE public.exercices_comptables
     SET statut = 'cloture', cloture_le = now(), is_actif = false, updated_at = now()
   WHERE exercice_id = _exercice_id;

  IF v_activer THEN
    UPDATE public.exercices_comptables SET is_actif = false WHERE is_actif AND exercice_id <> v_cible;
    UPDATE public.exercices_comptables
       SET is_actif = true, statut = 'actif', updated_at = now()
     WHERE exercice_id = v_cible;
  END IF;

  INSERT INTO public.exercice_cloture_journal (
    exercice_source_id, exercice_cible_id, date_cloture, cloture_par,
    nb_clients_reportes, montant_total_clients,
    nb_fournisseurs_reportes, montant_total_fournisseurs, details
  ) VALUES (
    _exercice_id, v_cible, now(),
    coalesce((SELECT email FROM auth.users WHERE id = auth.uid()), auth.uid()::text),
    0, 0, v_nb_fours, v_montant_fours,
    jsonb_build_object('activer_suivant', v_activer, 'reports_fournisseurs', v_reports, 'exercice_suivant_cree', v_cree,
                       'comptes', v_ctrl -> 'comptes', 'avertissements', v_ctrl -> 'blocages')
  );

  RETURN jsonb_build_object(
    'exercice_source_id', _exercice_id,
    'exercice_cible_id', v_cible,
    'exercice_suivant_cree', v_cree,
    'resultat', v_ctrl #> '{comptes,resultat}',
    'nb_clients_reportes', 0,
    'montant_total_clients', 0,
    'nb_fournisseurs_reportes', v_nb_fours,
    'montant_total_fournisseurs', v_montant_fours
  );
END $$;
REVOKE ALL ON FUNCTION public.executer_cloture_exercice(uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.executer_cloture_exercice(uuid, boolean) TO authenticated;

-- Contrôle global : repris à l'identique, statut « recu » ajouté.
CREATE OR REPLACE FUNCTION public.controle_integrite_global()
RETURNS TABLE(domaine text, anomalie text, piece text, reference text,
              montant_piece numeric, montant_ecritures numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'comptabilite.voir') THEN
    RAISE EXCEPTION 'Permission refusée : comptabilite.voir' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH ecr AS (
    -- Écritures actives des pièces générées, total au débit des lignes.
    SELECT split_part(e.piece_ref, ':', 1) AS type_piece,
           split_part(e.piece_ref, ':', 2)::uuid AS piece_id,
           count(*) AS nb,
           sum((SELECT coalesce(sum(l.debit), 0) FROM public.ecriture_lignes l
                 WHERE l.ecriture_id = e.ecriture_id)) AS total
      FROM public.ecritures_comptables e
     WHERE e.piece_ref ~ '^(FACT|PAI|ACH|BUL|RET):[0-9a-f-]{36}$'
       AND e.contrepassee_le IS NULL AND e.contrepassation_de IS NULL
     GROUP BY 1, 2
  ), src AS (
    SELECT 'FACT'::text AS type_piece, f.facture_id AS piece_id, f.reference, f.montant_total AS montant,
           (f.statut IS DISTINCT FROM 'annulee' AND coalesce(f.montant_total, 0) <> 0) AS doit
      FROM public.factures f
    UNION ALL
    SELECT 'PAI', p.paiement_id, p.reference, p.montant,
           (p.statut = 'valide' AND coalesce(p.montant, 0) <> 0)
      FROM public.paiements p
    UNION ALL
    SELECT 'ACH', a.achat_id, a.reference, a.montant,
           (a.statut IN ('confirme', 'recu', 'receptionne', 'paye') AND coalesce(a.montant, 0) <> 0)
      FROM public.achats a
  ), j AS (
    SELECT coalesce(s.type_piece, ecr.type_piece) AS type_piece,
           coalesce(s.piece_id, ecr.piece_id) AS piece_id,
           s.reference, s.montant, coalesce(s.doit, false) AS doit, s.piece_id IS NULL AS absente,
           ecr.nb, ecr.total
      FROM src s
      FULL JOIN (SELECT * FROM ecr WHERE ecr.type_piece IN ('FACT', 'PAI', 'ACH')) ecr
        ON ecr.type_piece = s.type_piece AND ecr.piece_id = s.piece_id
  )
  SELECT CASE j.type_piece WHEN 'ACH' THEN 'Achats' ELSE 'Ventes et encaissements' END,
         CASE
           WHEN j.absente THEN 'Écriture active d''une pièce supprimée'
           WHEN j.doit AND j.nb IS NULL THEN 'Pièce validée sans écriture'
           WHEN NOT j.doit AND j.nb IS NOT NULL THEN 'Écriture active d''une pièce annulée ou non validée'
           WHEN j.nb > 1 THEN 'Pièce comptabilisée plusieurs fois'
           ELSE 'Écriture ≠ pièce'
         END,
         j.type_piece || ':' || j.piece_id::text, j.reference, j.montant, j.total
    FROM j
   WHERE j.absente
      OR (j.doit AND j.nb IS NULL)
      OR (NOT j.doit AND j.nb IS NOT NULL)
      OR (j.doit AND (j.nb > 1 OR round(j.total) <> round(j.montant)))

  UNION ALL
  SELECT 'Comptabilité',
         CASE WHEN d.nb_lignes = 0 THEN 'Écriture sans lignes' ELSE 'Écriture déséquilibrée' END,
         coalesce(d.piece_ref, d.ecriture_id::text), d.reference, d.total_debit, d.total_credit
    FROM (
      SELECT e.ecriture_id, e.piece_ref, e.reference,
             count(l.ecriture_id) AS nb_lignes,
             coalesce(sum(l.debit), 0) AS total_debit, coalesce(sum(l.credit), 0) AS total_credit
        FROM public.ecritures_comptables e
        LEFT JOIN public.ecriture_lignes l ON l.ecriture_id = e.ecriture_id
       WHERE e.contrepassee_le IS NULL AND e.contrepassation_de IS NULL
       GROUP BY e.ecriture_id, e.piece_ref, e.reference
    ) d
   WHERE d.nb_lignes = 0 OR round(d.total_debit, 2) <> round(d.total_credit, 2)

  UNION ALL
  SELECT 'Paie', c.anomalie, 'BUL:' || c.bulletin_id::text, c.reference,
         c.montant_bulletin, c.montant_ecritures
    FROM public.paie_controle_ecarts() c

  UNION ALL
  SELECT 'Finances', 'Transaction « salaire » à rapprocher des bulletins (double comptage possible)',
         'TRX:' || t.transaction_id::text, t.reference, t.montant, NULL::numeric
    FROM public.transactions t
   WHERE t.statut = 'valide' AND lower(coalesce(t.categorie, '')) IN ('salaire', 'salaires');
END $$;
REVOKE ALL ON FUNCTION public.controle_integrite_global() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.controle_integrite_global() TO authenticated;

-- ─── 4. Créer, activer, modifier un exercice ────────────────────────────────
-- Trace de chaque changement (écrite par les fonctions ci-dessous, jamais par l'écran).
CREATE TABLE IF NOT EXISTS public.exercices_changements (
  changement_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercice_id uuid NOT NULL REFERENCES public.exercices_comptables(exercice_id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('creation', 'activation', 'modification')),
  avant jsonb,
  apres jsonb NOT NULL,
  pieces_rattachees integer NOT NULL DEFAULT 0,
  fait_par uuid DEFAULT auth.uid(),
  fait_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exercices_changements_exercice_idx ON public.exercices_changements (exercice_id);
ALTER TABLE public.exercices_changements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exercices_changements FROM anon, authenticated;
GRANT SELECT ON public.exercices_changements TO authenticated;
DROP POLICY IF EXISTS exercices_changements_read ON public.exercices_changements;
CREATE POLICY exercices_changements_read ON public.exercices_changements FOR SELECT TO authenticated
  USING ((SELECT public.has_permission(auth.uid(), 'comptabilite.voir')));

-- Contrôles communs à la création et à la modification.
CREATE OR REPLACE FUNCTION public._compta_exercice_valider(
  p_exercice_id uuid, p_code text, p_date_debut date, p_date_fin date)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(btrim(p_code), '') = '' THEN RAISE EXCEPTION 'Code de l''exercice obligatoire'; END IF;
  IF p_date_debut IS NULL OR p_date_fin IS NULL THEN RAISE EXCEPTION 'Dates de début et de fin obligatoires'; END IF;
  IF p_date_fin <= p_date_debut THEN
    RAISE EXCEPTION 'La date de fin doit être après la date de début';
  END IF;
  IF p_date_fin >= (p_date_debut + interval '18 months')::date THEN
    RAISE EXCEPTION 'Un exercice ne peut pas dépasser 18 mois : vérifiez les dates';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exercices_comptables e
              WHERE e.exercice_id IS DISTINCT FROM p_exercice_id
                AND lower(btrim(coalesce(e.code, e.libelle))) = lower(btrim(p_code))) THEN
    RAISE EXCEPTION 'Un exercice porte déjà le code %', btrim(p_code);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._compta_exercice_valider(uuid, text, date, date) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.compta_creer_exercice(p_code text, p_date_debut date, p_date_fin date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_min date; v_max date; v_n int; e record;
BEGIN
  IF NOT coalesce(public.is_global_scope(auth.uid()), false) THEN
    RAISE EXCEPTION 'Création d''exercice réservée au Super Administrateur' USING ERRCODE = '42501';
  END IF;
  -- Deux changements d'exercice simultanés sont sérialisés.
  LOCK TABLE public.exercices_comptables IN SHARE ROW EXCLUSIVE MODE;
  PERFORM public._compta_exercice_valider(NULL, p_code, p_date_debut, p_date_fin);

  SELECT coalesce(x.code, x.libelle) AS code INTO e FROM public.exercices_comptables x
   WHERE x.date_debut <= p_date_fin AND x.date_fin >= p_date_debut LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'Ces dates chevauchent l''exercice %', e.code; END IF;
  SELECT min(date_debut), max(date_fin) INTO v_min, v_max FROM public.exercices_comptables;
  -- Contigu à un exercice existant, sauf pour combler un trou déjà présent.
  IF v_max IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.exercices_comptables x
                      WHERE x.date_fin + 1 = p_date_debut OR x.date_debut - 1 = p_date_fin) THEN
    RAISE EXCEPTION 'L''exercice doit commencer le % (lendemain du dernier) ou finir le % (veille du premier)',
      to_char(v_max + 1, 'DD/MM/YYYY'), to_char(v_min - 1, 'DD/MM/YYYY');
  END IF;

  INSERT INTO public.exercices_comptables (libelle, code, date_debut, date_fin, statut, is_actif)
    VALUES (btrim(p_code), btrim(p_code), p_date_debut, p_date_fin, 'preparation', false)
    RETURNING exercice_id INTO v_id;
  v_n := public._compta_rattacher_pieces(v_id);
  INSERT INTO public.exercices_changements (exercice_id, action, apres, pieces_rattachees)
    VALUES (v_id, 'creation',
            jsonb_build_object('code', btrim(p_code), 'date_debut', p_date_debut, 'date_fin', p_date_fin), v_n);
  RETURN jsonb_build_object('exercice_id', v_id, 'pieces_rattachees', v_n);
END $$;
REVOKE ALL ON FUNCTION public.compta_creer_exercice(text, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.compta_creer_exercice(text, date, date) TO authenticated;

-- L'exercice en cours : un seul à la fois. L'ancien reste ouvert, à clôturer ensuite.
CREATE OR REPLACE FUNCTION public.compta_activer_exercice(p_exercice_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x public.exercices_comptables%ROWTYPE; v_avant jsonb;
BEGIN
  IF NOT coalesce(public.is_global_scope(auth.uid()), false) THEN
    RAISE EXCEPTION 'Activation d''exercice réservée au Super Administrateur' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE public.exercices_comptables IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO x FROM public.exercices_comptables WHERE exercice_id = p_exercice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable'; END IF;
  IF x.statut IN ('cloture', 'archive') THEN
    RAISE EXCEPTION 'Un exercice clôturé ne peut pas devenir l''exercice en cours';
  END IF;
  IF x.is_actif THEN RAISE EXCEPTION 'Cet exercice est déjà l''exercice en cours'; END IF;

  SELECT jsonb_build_object('exercice_en_cours', coalesce(code, libelle)) INTO v_avant
    FROM public.exercices_comptables WHERE is_actif LIMIT 1;
  UPDATE public.exercices_comptables SET is_actif = false, updated_at = now() WHERE is_actif;
  UPDATE public.exercices_comptables SET is_actif = true, statut = 'actif', updated_at = now()
   WHERE exercice_id = p_exercice_id;
  INSERT INTO public.exercices_changements (exercice_id, action, avant, apres)
    VALUES (p_exercice_id, 'activation', v_avant,
            jsonb_build_object('exercice_en_cours', coalesce(x.code, x.libelle)));
END $$;
REVOKE ALL ON FUNCTION public.compta_activer_exercice(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.compta_activer_exercice(uuid) TO authenticated;

-- Code et dates. La limite avec l'exercice voisin est commune : la déplacer ajuste le voisin
-- (bascule choisie entre juillet et août) et rattache les pièces concernées au bon exercice.
-- Le statut ne se modifie pas ici : activer, clôturer ou rouvrir.
CREATE OR REPLACE FUNCTION public.compta_modifier_exercice(
  p_exercice_id uuid, p_code text, p_date_debut date, p_date_fin date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  x public.exercices_comptables%ROWTYPE;
  v_prec public.exercices_comptables%ROWTYPE;
  v_suiv public.exercices_comptables%ROWTYPE;
  v_voisins text[] := '{}';
  v_n int := 0;
BEGIN
  IF NOT coalesce(public.is_global_scope(auth.uid()), false) THEN
    RAISE EXCEPTION 'Modification d''exercice réservée au Super Administrateur' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE public.exercices_comptables IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO x FROM public.exercices_comptables WHERE exercice_id = p_exercice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable'; END IF;
  IF x.statut IN ('cloture', 'archive') THEN
    RAISE EXCEPTION 'Exercice clôturé : rouvrez-le avec un motif avant de le modifier';
  END IF;
  PERFORM public._compta_exercice_valider(p_exercice_id, p_code, p_date_debut, p_date_fin);

  SELECT * INTO v_prec FROM public.exercices_comptables
   WHERE exercice_id <> p_exercice_id AND date_debut < x.date_debut ORDER BY date_debut DESC LIMIT 1;
  SELECT * INTO v_suiv FROM public.exercices_comptables
   WHERE exercice_id <> p_exercice_id AND date_debut > x.date_debut ORDER BY date_debut LIMIT 1;

  IF p_date_debut <> x.date_debut THEN
    IF v_prec.exercice_id IS NOT NULL AND v_prec.date_fin + 1 <> p_date_debut THEN
      IF v_prec.statut IN ('cloture', 'archive') THEN
        RAISE EXCEPTION 'L''exercice précédent (%) est clôturé : celui-ci doit commencer le %',
          coalesce(v_prec.code, v_prec.libelle), to_char(v_prec.date_fin + 1, 'DD/MM/YYYY');
      END IF;
      IF p_date_debut - 1 <= v_prec.date_debut THEN
        RAISE EXCEPTION 'Cette date de début recouvre tout l''exercice précédent (%)', coalesce(v_prec.code, v_prec.libelle);
      END IF;
      IF p_date_debut - 1 >= (v_prec.date_debut + interval '18 months')::date THEN
        RAISE EXCEPTION 'L''exercice précédent (%) dépasserait 18 mois', coalesce(v_prec.code, v_prec.libelle);
      END IF;
      UPDATE public.exercices_comptables SET date_fin = p_date_debut - 1, updated_at = now()
       WHERE exercice_id = v_prec.exercice_id;
      v_voisins := v_voisins || coalesce(v_prec.code, v_prec.libelle);
    END IF;
  END IF;
  IF p_date_fin <> x.date_fin THEN
    IF v_suiv.exercice_id IS NOT NULL AND v_suiv.date_debut - 1 <> p_date_fin THEN
      IF v_suiv.statut IN ('cloture', 'archive') THEN
        RAISE EXCEPTION 'L''exercice suivant (%) est clôturé : celui-ci doit finir le %',
          coalesce(v_suiv.code, v_suiv.libelle), to_char(v_suiv.date_debut - 1, 'DD/MM/YYYY');
      END IF;
      IF p_date_fin + 1 >= v_suiv.date_fin THEN
        RAISE EXCEPTION 'Cette date de fin recouvre tout l''exercice suivant (%)', coalesce(v_suiv.code, v_suiv.libelle);
      END IF;
      IF v_suiv.date_fin >= (p_date_fin + 1 + interval '18 months')::date THEN
        RAISE EXCEPTION 'L''exercice suivant (%) dépasserait 18 mois', coalesce(v_suiv.code, v_suiv.libelle);
      END IF;
      UPDATE public.exercices_comptables SET date_debut = p_date_fin + 1, updated_at = now()
       WHERE exercice_id = v_suiv.exercice_id;
      v_voisins := v_voisins || coalesce(v_suiv.code, v_suiv.libelle);
    END IF;
  END IF;

  UPDATE public.exercices_comptables
     SET code = btrim(p_code), libelle = btrim(p_code), date_debut = p_date_debut, date_fin = p_date_fin,
         updated_at = now()
   WHERE exercice_id = p_exercice_id;

  -- Période retirée sans exercice voisin pour la reprendre : refus si elle contient des écritures.
  IF EXISTS (SELECT 1 FROM public.ecritures_comptables e
              WHERE e.date_ecriture BETWEEN x.date_debut AND x.date_fin
                AND public._resolve_exercice_id(e.date_ecriture) IS NULL) THEN
    RAISE EXCEPTION 'Des écritures seraient hors de tout exercice : créez d''abord l''exercice voisin, puis déplacez la date';
  END IF;

  v_n := public._compta_rattacher_pieces(p_exercice_id);
  IF v_prec.exercice_id IS NOT NULL THEN v_n := v_n + public._compta_rattacher_pieces(v_prec.exercice_id); END IF;
  IF v_suiv.exercice_id IS NOT NULL THEN v_n := v_n + public._compta_rattacher_pieces(v_suiv.exercice_id); END IF;

  INSERT INTO public.exercices_changements (exercice_id, action, avant, apres, pieces_rattachees)
    VALUES (p_exercice_id, 'modification',
            jsonb_build_object('code', x.code, 'date_debut', x.date_debut, 'date_fin', x.date_fin),
            jsonb_build_object('code', btrim(p_code), 'date_debut', p_date_debut, 'date_fin', p_date_fin,
                               'voisins_ajustes', to_jsonb(v_voisins)), v_n);
  RETURN jsonb_build_object('exercices_ajustes', to_jsonb(v_voisins), 'pieces_rattachees', v_n);
END $$;
REVOKE ALL ON FUNCTION public.compta_modifier_exercice(uuid, text, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.compta_modifier_exercice(uuid, text, date, date) TO authenticated;

-- Plus d'écriture directe : tout passe par les fonctions contrôlées.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.exercices_comptables FROM anon, authenticated;
DO $$
BEGIN
  IF to_regclass('public.exercices') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.exercices FROM anon, authenticated;
  END IF;
END $$;

-- ─── 5. Rattrapage des achats « recu » (exercices ouverts seulement) ────────
DO $$
DECLARE r record; v_n int := 0;
BEGIN
  FOR r IN
    SELECT a.achat_id FROM public.achats a
      JOIN public.exercices_comptables x ON x.exercice_id = public._resolve_exercice_id(a.date_achat)
     WHERE a.statut = 'recu' AND coalesce(a.montant, 0) <> 0
       AND x.statut NOT IN ('cloture', 'archive')
       AND NOT EXISTS (SELECT 1 FROM public.ecritures_comptables e
                        WHERE e.piece_ref = 'ACH:' || a.achat_id::text)
     ORDER BY a.date_achat, a.achat_id
  LOOP
    PERFORM public.generate_ecriture_achat(r.achat_id);
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '0150 : % écriture(s) d''achat créée(s)', v_n;
END $$;
