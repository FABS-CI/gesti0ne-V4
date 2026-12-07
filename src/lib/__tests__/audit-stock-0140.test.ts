// @vitest-environment node
// Audit global du 02/12/2026 (SQL réel des migrations, base PGlite jetable).
// N1 et N3 : corrigés par 0140 — chaque test vérifie la règle corrigée ET reproduit
// l'ancien défaut avec la définition d'avant 0140.
// N4 : défaut constaté dans les migrations du dépôt, à confirmer sur la base réelle
// (non corrigé ici) ; le test décrit le comportement actuel.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SOCLE_SUPABASE, UTILISATEUR, fonctionMigration } from "@/test/pg-migrations";

let db: PGlite;
const DEPOT = "00000000-0000-0000-0000-0000000000d1";
const PA = "00000000-0000-0000-0000-0000000000a1";
const CMD = "00000000-0000-0000-0000-00000000c001";
const RET = "00000000-0000-0000-0000-00000000e001";
const LR = "00000000-0000-0000-0000-00000000e101";

async function erreur(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
const stock = async () =>
  Number(
    (
      await db.query<{ q: string }>(
        `SELECT coalesce((SELECT quantite FROM public.stocks_depots WHERE produit_id='${PA}' AND depot_id='${DEPOT}'),0) AS q`,
      )
    ).rows[0].q,
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SOCLE_SUPABASE);
  await db.exec(`
    CREATE FUNCTION public.has_permission_v2(_u uuid, _c text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE FUNCTION public.assert_permission(_c text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION public._recalc_solde_client_internal(_c uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION public._current_user_display_name() RETURNS text LANGUAGE sql AS $$ SELECT 'Testeur'::text $$;
    CREATE FUNCTION public._retour_audit(_id uuid, _a text, _d jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE TABLE public.produits (produit_id uuid PRIMARY KEY, reference text, titre text NOT NULL);
    CREATE TABLE public.depots (depot_id uuid PRIMARY KEY, is_principal boolean);
    CREATE TABLE public.stocks_depots (produit_id uuid, depot_id uuid, quantite numeric NOT NULL DEFAULT 0 CHECK (quantite >= 0),
      updated_at timestamptz, PRIMARY KEY (produit_id, depot_id));
    CREATE TABLE public.stock_mouvements (mouvement_id serial PRIMARY KEY, produit_id uuid, depot_id uuid, type text,
      quantite numeric, quantite_entree numeric, quantite_sortie numeric, stock_resultant numeric, origine text,
      document_id uuid, document_reference text, document_table text, user_id uuid, user_nom text, motif text, observation text);
    CREATE TABLE public.commandes (commande_id uuid PRIMARY KEY, reference text, client_id uuid, client_nom text,
      etablissement text, representant_nom text, telephone text, ville text, adresse text, observations text, notes text,
      depot_id uuid, statut text, type_frais_transport text, montant_frais_transport numeric,
      taux_tva numeric DEFAULT 0, remise_globale_pct numeric DEFAULT 0, nb_produits int, total_quantite int,
      total_ht_brut numeric, total_remises_lignes numeric, total_ht_net numeric, remise_globale_montant numeric,
      montant_tva numeric, montant_ttc numeric, net_a_payer numeric, montant_total numeric, updated_at timestamptz);
    CREATE TABLE public.commande_lignes (ligne_id serial PRIMARY KEY, commande_id uuid, produit_id uuid,
      reference_produit text, designation text, quantite numeric, prix_unitaire numeric, remise_pct numeric,
      montant_remise numeric, total_ligne numeric, total_ht_ligne numeric);
    CREATE TABLE public.factures (facture_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), commande_id uuid, client_id uuid,
      statut text, montant_paye numeric, montant_total numeric, type_frais_transport text,
      montant_frais_transport numeric, created_at timestamptz DEFAULT now());
    CREATE TABLE public.fne_factures (facture_id uuid, statut text);
    CREATE TABLE public.livsuivi_commandes (commande_id uuid, statut text);
    CREATE TABLE public.achats (achat_id uuid PRIMARY KEY, statut text);
    CREATE TABLE public.retours (retour_id uuid PRIMARY KEY, numero text, reference text, statut text, depot_id uuid,
      receptionne_par uuid, receptionne_par_nom text, receptionne_at timestamptz, version_no int DEFAULT 1,
      updated_at timestamptz, workflow_approval_id uuid);
    CREATE TABLE public.retour_lignes (ligne_id uuid PRIMARY KEY, retour_id uuid, produit_id uuid, quantite numeric,
      quantite_demandee numeric, quantite_recue numeric, etat_reception text, etat_produit text, commentaire_reception text);
    CREATE TABLE public.workflow_approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workflow_code text, module text,
      entity_type text, entity_id uuid, reference text, statut text, demandeur_id uuid, demandeur_nom text, metadata jsonb,
      approbateur_id uuid, approbateur_nom text, decided_at timestamptz, version_no int DEFAULT 1);
  `);
  for (const f of [
    "_commande_avant_validation(",
    "_commande_marchandise_partie(",
    "_commande_facture_dgi(",
    "_commande_assert_droit(",
    "modifier_commande(",
    "trg_stock_mouvements_guard(",
    "_retour_receptionner_core(",
    "_raise_bad_transition(",
    "trg_guard_statut_commandes(",
    "guard_commande_status(",
    "trg_guard_statut_achats(",
    "guard_achat_status(",
  ]) {
    await db.exec(fonctionMigration(f));
  }
  // Déclencheurs tels que créés par les migrations du dépôt.
  await db.exec(`
    CREATE TRIGGER trg_stock_mouvements_guard BEFORE INSERT ON public.stock_mouvements
      FOR EACH ROW EXECUTE FUNCTION public.trg_stock_mouvements_guard();
    CREATE TRIGGER trg_guard_commande_status BEFORE UPDATE ON public.commandes
      FOR EACH ROW EXECUTE FUNCTION public.guard_commande_status();
    CREATE TRIGGER trg_guard_statut_commandes BEFORE UPDATE OF statut ON public.commandes
      FOR EACH ROW EXECUTE FUNCTION public.trg_guard_statut_commandes();
    CREATE TRIGGER trg_guard_achat_status BEFORE UPDATE ON public.achats
      FOR EACH ROW EXECUTE FUNCTION public.guard_achat_status();
    CREATE TRIGGER trg_guard_statut_achats BEFORE UPDATE OF statut ON public.achats
      FOR EACH ROW EXECUTE FUNCTION public.trg_guard_statut_achats();
  `);
  await db.exec(UTILISATEUR);
});

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    ALTER TABLE public.commandes DISABLE TRIGGER USER;
    TRUNCATE public.produits, public.depots, public.stocks_depots, public.stock_mouvements, public.commandes,
      public.commande_lignes, public.retours, public.retour_lignes, public.achats;
    ALTER TABLE public.commandes ENABLE TRIGGER USER;
    INSERT INTO public.depots VALUES ('${DEPOT}', true);
    INSERT INTO public.produits VALUES ('${PA}', 'FABS-CI85-2', 'Cahier Éducation musicale Tle');
  `);
});

const AVANT_0140 = "0140_stock_antidoublon_et_reception_retours";

async function commandeValidee() {
  await db.exec(`
    INSERT INTO public.commandes(commande_id, reference, client_id, depot_id, statut)
      VALUES ('${CMD}', 'CMD-1', gen_random_uuid(), '${DEPOT}', 'validee');
    INSERT INTO public.commande_lignes(commande_id, produit_id, designation, quantite, prix_unitaire)
      VALUES ('${CMD}', '${PA}', 'x', 50, 1000);
    INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 100);
  `);
}
const modifier = (q: number) =>
  db.query(`SELECT * FROM public.modifier_commande($1::uuid, $2::jsonb)`, [
    CMD,
    JSON.stringify({ lignes: [{ produit_id: PA, quantite: q, prix_unitaire: 1000, designation: "x" }] }),
  ]);

describe("N1 — modifications successives d'une commande validée", () => {
  it("après 0140 : 50 → 60 → 70 → 55 → 52, stock juste, chaque écart tracé", async () => {
    await commandeValidee();
    for (const q of [60, 70, 55, 52]) await modifier(q);
    expect(await stock()).toBe(98); // 100 − (52 − 50)
    const n = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM public.stock_mouvements WHERE origine='modification_commande'`,
    );
    expect(Number(n.rows[0].n)).toBe(4);
  });

  it("l'anti-doublon reste actif pour les autres origines (ex. vente)", async () => {
    const vente = `INSERT INTO public.stock_mouvements(produit_id, depot_id, type, quantite, origine, document_id)
                   VALUES ('${PA}', '${DEPOT}', 'sortie', 1, 'vente', '${CMD}')`;
    await db.exec(vente);
    expect(await erreur(db.exec(vente))).toMatch(/Doublon détecté/);
  });

  it("avant 0140 : la 2e hausse était refusée « Doublon détecté »", async () => {
    await db.exec(fonctionMigration("trg_stock_mouvements_guard(", AVANT_0140));
    await commandeValidee();
    await modifier(60);
    expect(await erreur(modifier(70))).toMatch(/Doublon détecté/);
    await db.exec(fonctionMigration("trg_stock_mouvements_guard("));
  });
});

describe("N3 — réception d'un retour plafonnée", () => {
  const preparer = () =>
    db.exec(`
      INSERT INTO public.retours(retour_id, numero, statut, depot_id) VALUES ('${RET}', 'RET-1', 'attente_reception', '${DEPOT}');
      INSERT INTO public.retour_lignes(ligne_id, retour_id, produit_id, quantite, quantite_demandee)
        VALUES ('${LR}', '${RET}', '${PA}', 5, 5);
      INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 10);
    `);
  const recevoir = (q: number, ligne = LR) =>
    db.query(`SELECT public._retour_receptionner_core($1::uuid, $2::jsonb)`, [
      RET,
      JSON.stringify([{ ligne_id: ligne, quantite_recue: q, etat_reception: "conforme" }]),
    ]);

  it("après 0140 : 500 reçus pour 5 retournés → refus, rien n'a bougé", async () => {
    await preparer();
    expect(await erreur(recevoir(500))).toMatch(/supérieure à la quantité retournée \(5\)/);
    expect(await stock()).toBe(10);
    const r = await db.query<{ statut: string }>(`SELECT statut FROM public.retours`);
    expect(r.rows[0].statut).toBe("attente_reception");
  });

  it("après 0140 : quantité négative, décimale ou ligne d'un autre retour refusées", async () => {
    await preparer();
    expect(await erreur(recevoir(-3))).toMatch(/invalide/);
    expect(await erreur(recevoir(2.5))).toMatch(/invalide/);
    expect(await erreur(recevoir(1, "00000000-0000-0000-0000-00000000ffff"))).toMatch(/absente/);
  });

  it("après 0140 : réception normale (5 sur 5) → +5 en stock", async () => {
    await preparer();
    await recevoir(5);
    expect(await stock()).toBe(15);
  });

  const LR2 = "00000000-0000-0000-0000-00000000e102";
  const deuxLignes = () =>
    db.exec(`
      INSERT INTO public.retour_lignes(ligne_id, retour_id, produit_id, quantite, quantite_demandee)
        VALUES ('${LR2}', '${RET}', '${PA}', 3, 3);
    `);
  const recevoirLignes = (lignes: object[]) =>
    db.query(`SELECT public._retour_receptionner_core($1::uuid, $2::jsonb)`, [
      RET,
      JSON.stringify(lignes),
    ]);
  const mouvements = async () =>
    (
      await db.query<{ type: string; quantite: string; motif: string }>(
        `SELECT type, quantite, motif FROM public.stock_mouvements WHERE origine='retour' ORDER BY type`,
      )
    ).rows.map((r) => ({ type: r.type, quantite: Number(r.quantite), motif: r.motif }));

  it("après 0140 : deux lignes du même produit en bon état → +8, un seul mouvement", async () => {
    await preparer();
    await deuxLignes();
    await recevoirLignes([
      { ligne_id: LR, quantite_recue: 5, etat_reception: "conforme" },
      { ligne_id: LR2, quantite_recue: 3, etat_reception: "conforme" },
    ]);
    expect(await stock()).toBe(18);
    expect(await mouvements()).toEqual([
      { type: "entree", quantite: 8, motif: "Retour client (revendable)" },
    ]);
  });

  it("après 0140 : même produit, une ligne conforme et deux non réintégrées → entrée + une perte", async () => {
    await preparer();
    await deuxLignes();
    const LR3 = "00000000-0000-0000-0000-00000000e103";
    await db.exec(`INSERT INTO public.retour_lignes(ligne_id, retour_id, produit_id, quantite, quantite_demandee)
                   VALUES ('${LR3}', '${RET}', '${PA}', 2, 2)`);
    await recevoirLignes([
      { ligne_id: LR, quantite_recue: 4, etat_reception: "conforme" },
      { ligne_id: LR2, quantite_recue: 3, etat_reception: "endommage" },
      { ligne_id: LR3, quantite_recue: 2, etat_reception: "manquant" },
    ]);
    expect(await stock()).toBe(14);
    expect(await mouvements()).toEqual([
      { type: "entree", quantite: 4, motif: "Retour client (revendable)" },
      { type: "perte", quantite: 5, motif: "Retour client (endommage, perdu) — non réintégré" },
    ]);
  });

  it("après 0140 : une même ligne envoyée deux fois → refus, rien n'a bougé", async () => {
    await preparer();
    expect(
      await erreur(
        recevoirLignes([
          { ligne_id: LR, quantite_recue: 5, etat_reception: "conforme" },
          { ligne_id: LR, quantite_recue: 5, etat_reception: "endommage" },
        ]),
      ),
    ).toMatch(/plusieurs fois/);
    expect(await stock()).toBe(10);
    const r = await db.query<{ statut: string; quantite_recue: string | null }>(
      `SELECT r.statut, l.quantite_recue FROM public.retours r JOIN public.retour_lignes l USING (retour_id)`,
    );
    expect(r.rows[0]).toEqual({ statut: "attente_reception", quantite_recue: null });
  });

  it("avant 0140 : deux lignes du même produit en bon état → « Doublon détecté »", async () => {
    await db.exec(fonctionMigration("_retour_receptionner_core(", AVANT_0140));
    await preparer();
    await deuxLignes();
    expect(
      await erreur(
        recevoirLignes([
          { ligne_id: LR, quantite_recue: 5, etat_reception: "conforme" },
          { ligne_id: LR2, quantite_recue: 3, etat_reception: "conforme" },
        ]),
      ),
    ).toMatch(/Doublon détecté/);
    await db.exec(fonctionMigration("_retour_receptionner_core("));
  });

  it("avant 0140 : 500 reçus pour 5 retournés → +500 en stock", async () => {
    await db.exec(fonctionMigration("_retour_receptionner_core(", AVANT_0140));
    await preparer();
    await recevoir(500);
    expect(await stock()).toBe(510);
    await db.exec(fonctionMigration("_retour_receptionner_core("));
  });
});

describe("N4 — verrous de statut contradictoires (selon les migrations du dépôt)", () => {
  it("achats : confirmer, réceptionner, payer échouent tous", async () => {
    for (const [de, vers] of [
      ["brouillon", "confirme"],
      ["confirme", "receptionne"],
      ["receptionne", "paye"],
    ]) {
      await db.exec(`TRUNCATE public.achats; INSERT INTO public.achats VALUES (gen_random_uuid(), '${de}')`);
      expect(await erreur(db.exec(`UPDATE public.achats SET statut='${vers}'`))).toMatch(/interdite/);
    }
  });

  it("commandes : brouillon → validee et validee → livraison_en_cours refusées", async () => {
    await db.exec(`INSERT INTO public.commandes(commande_id, statut) VALUES ('${CMD}', 'brouillon')`);
    expect(await erreur(db.exec(`UPDATE public.commandes SET statut='validee'`))).toMatch(/interdite/);
    await db.exec(`ALTER TABLE public.commandes DISABLE TRIGGER USER;
                   UPDATE public.commandes SET statut='validee';
                   ALTER TABLE public.commandes ENABLE TRIGGER USER;`);
    expect(await erreur(db.exec(`UPDATE public.commandes SET statut='livraison_en_cours'`))).toMatch(
      /interdite/,
    );
  });
});
