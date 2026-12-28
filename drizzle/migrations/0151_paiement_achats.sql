-- 0151_paiement_achats
-- Paiement des achats fournisseurs : aucun écran ne permettait de marquer un achat payé, et
-- aucune écriture de règlement n'existait. À appliquer APRÈS 0150.
--
-- 1. Table paiements_achats : un achat se règle en une ou plusieurs fois.
-- 2. payer_achat_montant : enregistre le paiement et son écriture (débit 401 Fournisseurs,
--    crédit 571 Caisse, 521 Banque ou 585 Mobile Money). L'achat soldé passe à « paye ».
-- 3. annuler_paiement_achat : motif obligatoire, écriture contre-passée, achat rouvert.
-- 4. Un achat qui porte un paiement ne change ni de montant ni de fournisseur et ne se
--    supprime pas ; le statut « paye » ne se pose que par un paiement.
-- 5. Clôture et contrôle global : la dette fournisseur est le RESTE dû à la date de clôture.
-- L'ancienne payer_achat(uuid), sans écriture ni trace, est retirée (aucun écran ne l'appelle).
-- Un achat déjà « paye » avant cette migration, sans paiement enregistré, est réputé soldé.
-- Rejouable. Aucune suppression de données.

CREATE TABLE IF NOT EXISTS public.paiements_achats (
  paiement_achat_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  achat_id uuid NOT NULL REFERENCES public.achats(achat_id) ON DELETE RESTRICT,
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  date_paiement date NOT NULL,
  mode_paiement text NOT NULL,
  reference_reglement text,
  statut text NOT NULL DEFAULT 'valide' CHECK (statut IN ('valide', 'annule')),
  exercice_id uuid,
  -- Générée à l'ouverture du formulaire : un double clic n'enregistre qu'un paiement.
  cle_idempotence uuid UNIQUE,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  annule_le timestamptz,
  annule_par uuid,
  motif_annulation text
);
CREATE INDEX IF NOT EXISTS paiements_achats_achat_idx ON public.paiements_achats (achat_id);
ALTER TABLE public.paiements_achats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paiements_achats FROM anon, authenticated;
GRANT SELECT ON public.paiements_achats TO authenticated;
GRANT ALL ON public.paiements_achats TO service_role;
DROP POLICY IF EXISTS paiements_achats_lecture ON public.paiements_achats;
CREATE POLICY paiements_achats_lecture ON public.paiements_achats FOR SELECT TO authenticated
  USING ((SELECT public.has_permission(auth.uid(), 'achats.voir')
              OR public.has_permission(auth.uid(), 'comptabilite.voir')));

-- Reste dû d'un achat à une date (tous les paiements si _date est vide).
CREATE OR REPLACE FUNCTION public._achat_reste_du(_achat_id uuid, _date date DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
           WHEN a.statut NOT IN ('confirme', 'recu', 'receptionne', 'paye') THEN 0
           WHEN a.statut = 'paye' AND NOT EXISTS (
             SELECT 1 FROM public.paiements_achats p WHERE p.achat_id = a.achat_id AND p.statut = 'valide') THEN 0
           ELSE coalesce(a.montant, 0) - coalesce((
             SELECT sum(p.montant) FROM public.paiements_achats p
              WHERE p.achat_id = a.achat_id AND p.statut = 'valide'
                AND (_date IS NULL OR p.date_paiement <= _date)), 0)
         END
    FROM public.achats a WHERE a.achat_id = _achat_id;
$$;
REVOKE ALL ON FUNCTION public._achat_reste_du(uuid, date) FROM public, anon, authenticated;

-- ─── Verrous de l'achat ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._achat_paiement_protege()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_paye boolean;
BEGIN
  IF coalesce(current_setting('achats.paiement', true), '') = 'on' THEN RETURN NEW; END IF;
  v_paye := EXISTS (SELECT 1 FROM public.paiements_achats p
                     WHERE p.achat_id = OLD.achat_id AND p.statut = 'valide');
  IF TG_OP = 'DELETE' THEN
    IF v_paye THEN
      RAISE EXCEPTION 'L''achat % porte un paiement : annulez d''abord le paiement', OLD.reference
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF v_paye AND (NEW.montant IS DISTINCT FROM OLD.montant
                 OR NEW.fournisseur_id IS DISTINCT FROM OLD.fournisseur_id
                 OR NEW.statut IS DISTINCT FROM OLD.statut) THEN
    RAISE EXCEPTION 'L''achat % porte un paiement : annulez d''abord le paiement', OLD.reference
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.statut = 'paye' AND OLD.statut IS DISTINCT FROM 'paye'
     AND NOT public._compta_contexte_technique() THEN
    RAISE EXCEPTION 'Un achat devient payé en enregistrant son paiement' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_achat_paiement_protege ON public.achats;
CREATE TRIGGER trg_achat_paiement_protege BEFORE UPDATE OR DELETE ON public.achats
  FOR EACH ROW EXECUTE FUNCTION public._achat_paiement_protege();

-- Les deux anciens verrous de statut ne connaissent pas ces passages. Ils sont recréés, s'ils
-- existent, sans changer leurs fonctions (elles appartiennent aussi à 0149).
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT g.tgname, p.proname, g.tgname = 'trg_guard_statut_achats' AS sur_statut
      FROM pg_trigger g JOIN pg_proc p ON p.oid = g.tgfoid
     WHERE g.tgrelid = 'public.achats'::regclass AND NOT g.tgisinternal
       AND g.tgname IN ('trg_guard_achat_status', 'trg_guard_statut_achats')
  LOOP
    EXECUTE format('DROP TRIGGER %I ON public.achats', t.tgname);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE %s ON public.achats FOR EACH ROW
         WHEN (NOT (OLD.statut IN (''confirme'', ''recu'', ''receptionne'') AND NEW.statut = ''paye'')
           AND NOT (OLD.statut = ''paye'' AND NEW.statut = ''recu''))
         EXECUTE FUNCTION public.%I()',
      t.tgname, CASE WHEN t.sur_statut THEN 'OF statut' ELSE '' END, t.proname);
  END LOOP;
END $$;

-- ─── Payer ──────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.payer_achat(uuid);

CREATE OR REPLACE FUNCTION public.payer_achat_montant(
  _achat_id uuid, _montant numeric, _date date, _mode text,
  _reference_reglement text DEFAULT NULL, _cle_idempotence uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; m record; v_reste numeric; v_montant numeric := round(_montant, 2);
        v_ex uuid; v_id uuid; v_ref text; v_ecr uuid; v_lib text; v_mode text := lower(btrim(coalesce(_mode, '')));
BEGIN
  IF NOT public.has_permission(auth.uid(), 'achats.payer') THEN
    RAISE EXCEPTION 'Permission refusée : achats.payer' USING ERRCODE = '42501';
  END IF;
  -- Deux paiements simultanés du même achat sont sérialisés.
  SELECT * INTO a FROM public.achats WHERE achat_id = _achat_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Achat introuvable'; END IF;

  SELECT p.paiement_achat_id, p.reference INTO v_id, v_ref FROM public.paiements_achats p
   WHERE p.cle_idempotence = _cle_idempotence AND p.achat_id = _achat_id;
  IF FOUND THEN
    RETURN jsonb_build_object('paiement_achat_id', v_id, 'reference', v_ref,
                              'reste', public._achat_reste_du(_achat_id));
  END IF;

  IF a.statut = 'paye' THEN RAISE EXCEPTION 'L''achat % est déjà payé', a.reference; END IF;
  IF a.statut NOT IN ('confirme', 'recu', 'receptionne') THEN
    RAISE EXCEPTION 'Seul un achat reçu se paie (statut actuel : %)', a.statut;
  END IF;
  IF v_montant IS NULL OR v_montant <= 0 THEN RAISE EXCEPTION 'Montant invalide'; END IF;
  IF _date IS NULL OR _date > current_date THEN RAISE EXCEPTION 'Date de paiement invalide : elle ne peut pas être future'; END IF;
  IF v_mode NOT IN ('especes', 'virement', 'cheque', 'mobile_money', 'carte') THEN
    RAISE EXCEPTION 'Moyen de paiement invalide';
  END IF;
  v_reste := public._achat_reste_du(_achat_id);
  IF v_montant > v_reste THEN
    RAISE EXCEPTION 'Paiement refusé : reste à payer % FCFA, demandé % FCFA', round(v_reste), round(v_montant);
  END IF;
  v_ex := public._resolve_exercice_id(_date);
  IF v_ex IS NULL THEN RAISE EXCEPTION 'Aucun exercice ne couvre cette date de paiement'; END IF;
  IF public._compta_exercice_clos(v_ex) THEN
    RAISE EXCEPTION 'L''exercice de cette date de paiement est clôturé' USING ERRCODE = 'check_violation';
  END IF;

  v_ref := public._next_ref('PAF', 'public.paiements_achats'::regclass, 'reference');
  INSERT INTO public.paiements_achats
    (reference, achat_id, montant, date_paiement, mode_paiement, reference_reglement, exercice_id, cle_idempotence)
  VALUES (v_ref, _achat_id, v_montant, _date, v_mode, nullif(btrim(_reference_reglement), ''), v_ex, _cle_idempotence)
  RETURNING paiement_achat_id INTO v_id;

  SELECT * INTO m FROM public._compte_mode_paiement(v_mode);
  v_lib := 'Paiement achat ' || coalesce(a.reference, '') || ' - ' || coalesce(a.fournisseur_nom, '');
  INSERT INTO public.ecritures_comptables
    (reference, journal_id, journal, date_ecriture, libelle, montant, statut, piece_ref, exercice_id)
  VALUES (v_ref, public._journal_id(m.journal), m.journal, _date, v_lib, v_montant, 'valide', 'PAC:' || v_id::text, v_ex)
  RETURNING ecriture_id INTO v_ecr;
  INSERT INTO public.ecriture_lignes (ecriture_id, numero_compte, compte, compte_libelle, libelle, debit, credit) VALUES
    (v_ecr, '401', '401', 'Fournisseurs', v_lib, v_montant, 0),
    (v_ecr, m.compte, m.compte,
     CASE m.compte WHEN '571' THEN 'Caisse' WHEN '521' THEN 'Banque' WHEN '585' THEN 'Mobile Money' ELSE 'Trésorerie' END,
     v_lib, 0, v_montant);

  IF v_montant = v_reste THEN
    PERFORM set_config('achats.paiement', 'on', true);
    UPDATE public.achats SET statut = 'paye' WHERE achat_id = _achat_id;
    PERFORM set_config('achats.paiement', '', true);
  END IF;
  RETURN jsonb_build_object('paiement_achat_id', v_id, 'reference', v_ref, 'reste', v_reste - v_montant);
END $$;
REVOKE ALL ON FUNCTION public.payer_achat_montant(uuid, numeric, date, text, text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.payer_achat_montant(uuid, numeric, date, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.annuler_paiement_achat(_paiement_achat_id uuid, _motif text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; v_achat uuid;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'paiements.annuler') THEN
    RAISE EXCEPTION 'Permission refusée : paiements.annuler' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(coalesce(_motif, ''))) < 3 THEN RAISE EXCEPTION 'Motif d''annulation obligatoire'; END IF;
  -- Même ordre de verrouillage que le paiement : l'achat d'abord.
  SELECT achat_id INTO v_achat FROM public.paiements_achats WHERE paiement_achat_id = _paiement_achat_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paiement introuvable'; END IF;
  PERFORM 1 FROM public.achats WHERE achat_id = v_achat FOR UPDATE;
  SELECT * INTO p FROM public.paiements_achats WHERE paiement_achat_id = _paiement_achat_id FOR UPDATE;
  IF p.statut = 'annule' THEN RAISE EXCEPTION 'Paiement % déjà annulé', p.reference; END IF;

  UPDATE public.paiements_achats
     SET statut = 'annule', annule_le = now(), annule_par = auth.uid(), motif_annulation = btrim(_motif)
   WHERE paiement_achat_id = _paiement_achat_id;
  PERFORM public._delete_ecriture_piece('PAC:' || _paiement_achat_id::text);
  PERFORM set_config('achats.paiement', 'on', true);
  UPDATE public.achats SET statut = 'recu' WHERE achat_id = v_achat AND statut = 'paye';
  PERFORM set_config('achats.paiement', '', true);
END $$;
REVOKE ALL ON FUNCTION public.annuler_paiement_achat(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.annuler_paiement_achat(uuid, text) TO authenticated;

-- ─── Clôture : reste dû à la date de clôture ────────────────────────────────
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
    UNION ALL
    SELECT 'PAC:' || pa.paiement_achat_id::text FROM public.paiements_achats pa
     WHERE pa.date_paiement BETWEEN x.date_debut AND x.date_fin AND pa.statut = 'valide'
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
    SELECT count(*), coalesce(sum(d.reste), 0) INTO n, v_dus
      FROM (SELECT public._achat_reste_du(a.achat_id, x.date_fin) AS reste FROM public.achats a
             WHERE a.fournisseur_id IS NOT NULL AND a.date_achat <= x.date_fin
               AND a.statut IN ('confirme', 'recu', 'receptionne', 'paye')) d
     WHERE d.reste <> 0;
    IF n > 0 THEN
      b := b || jsonb_build_object('code', 'achats_non_payes', 'severite', 'warning', 'nombre', n,
        'message', format('%s achat(s) non soldé(s) à la date de clôture, reste %s FCFA : reporté en dettes fournisseurs.',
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
      SELECT a.fournisseur_id, sum(public._achat_reste_du(a.achat_id, x.date_fin)) AS montant
        FROM public.achats a
       WHERE a.fournisseur_id IS NOT NULL AND a.date_achat <= x.date_fin
         AND a.statut IN ('confirme', 'recu', 'receptionne', 'paye')
       GROUP BY a.fournisseur_id
      HAVING sum(public._achat_reste_du(a.achat_id, x.date_fin)) <> 0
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

-- ─── Contrôle global et neutralisation : écritures « PAC: » ─────────────────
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
     WHERE e.piece_ref ~ '^(FACT|PAI|ACH|PAC|BUL|RET):[0-9a-f-]{36}$'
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
    UNION ALL
    SELECT 'PAC', pa.paiement_achat_id, pa.reference, pa.montant, pa.statut = 'valide'
      FROM public.paiements_achats pa
  ), j AS (
    SELECT coalesce(s.type_piece, ecr.type_piece) AS type_piece,
           coalesce(s.piece_id, ecr.piece_id) AS piece_id,
           s.reference, s.montant, coalesce(s.doit, false) AS doit, s.piece_id IS NULL AS absente,
           ecr.nb, ecr.total
      FROM src s
      FULL JOIN (SELECT * FROM ecr WHERE ecr.type_piece IN ('FACT', 'PAI', 'ACH', 'PAC')) ecr
        ON ecr.type_piece = s.type_piece AND ecr.piece_id = s.piece_id
  )
  SELECT CASE WHEN j.type_piece IN ('ACH', 'PAC') THEN 'Achats' ELSE 'Ventes et encaissements' END,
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

CREATE OR REPLACE FUNCTION public.compta_neutraliser_ecriture(p_ecriture_id uuid, p_motif text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e record; v_cp uuid; v_d numeric; v_c numeric; v_n bigint;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'comptabilite.modifier') THEN
    RAISE EXCEPTION 'Permission refusée : comptabilite.modifier' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(coalesce(p_motif, ''))) < 5 THEN
    RAISE EXCEPTION 'Motif obligatoire (5 caractères au moins)';
  END IF;
  SELECT * INTO e FROM public.ecritures_comptables WHERE ecriture_id = p_ecriture_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture inconnue'; END IF;
  IF e.contrepassee_le IS NOT NULL OR e.contrepassation_de IS NOT NULL THEN
    RAISE EXCEPTION 'Écriture % déjà contre-passée, ou contre-passation elle-même', e.reference;
  END IF;
  IF coalesce(e.piece_ref, '') ~ '^(FACT|PAI|ACH|PAC|BUL|RET|RMB):' THEN
    RAISE EXCEPTION 'Écriture % générée par une pièce : annulez la pièce', e.reference;
  END IF;
  IF public._compta_exercice_clos(e.exercice_id) THEN
    RAISE EXCEPTION 'Écriture % : exercice clôturé', e.reference;
  END IF;
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) INTO v_d, v_c, v_n
    FROM public.ecriture_lignes WHERE ecriture_id = e.ecriture_id;

  INSERT INTO public.ecritures_comptables
    (reference, journal_id, journal, date_ecriture, libelle, montant, montant_total, statut,
     piece_ref, source_type, source_id, contrepassation_de)
  VALUES
    ('CP-' || coalesce(e.reference, left(e.ecriture_id::text, 8)), e.journal_id, e.journal,
     e.date_ecriture, 'Neutralisation : ' || btrim(p_motif), e.montant, e.montant_total,
     -- L'inverse d'une écriture déséquilibrée l'est aussi : elle ne peut pas être validée.
     CASE WHEN v_n > 0 AND abs(v_d - v_c) <= 0.01 THEN 'valide' ELSE 'brouillon' END,
     'CONTREPASSATION:' || e.ecriture_id::text, e.source_type, e.source_id, e.ecriture_id)
  RETURNING ecriture_id INTO v_cp;
  INSERT INTO public.ecriture_lignes
    (ecriture_id, compte_id, numero_compte, compte, compte_libelle, libelle, debit, credit)
  SELECT v_cp, compte_id, numero_compte, compte, compte_libelle,
         'Neutralisation : ' || coalesce(libelle, ''), credit, debit
    FROM public.ecriture_lignes WHERE ecriture_id = e.ecriture_id;
  UPDATE public.ecritures_comptables
     SET contrepassee_le = now(), contrepassee_par = v_cp
   WHERE ecriture_id = e.ecriture_id;
  RETURN v_cp;
END $$;
REVOKE ALL ON FUNCTION public.compta_neutraliser_ecriture(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.compta_neutraliser_ecriture(uuid, text) TO authenticated;
