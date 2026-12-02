// @vitest-environment node
// Moteur de stock des commandes (SQL réel des migrations) : modifier_commande ne sort ou ne
// remet que l'écart, refuse proprement une hausse non couverte (0139), annuler_commande
// remet le stock une seule fois. Base PGlite jetable, tables réduites aux colonnes utilisées.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SOCLE_SUPABASE, UTILISATEUR, fonctionMigration } from "@/test/pg-migrations";

let db: PGlite;

const DEPOT = "00000000-0000-0000-0000-0000000000d1";
const PA = "00000000-0000-0000-0000-0000000000a1"; // FABS-CI85-2
const PB = "00000000-0000-0000-0000-0000000000b1";
const PC = "00000000-0000-0000-0000-0000000000c1";
const CMD = "00000000-0000-0000-0000-00000000c001";
const CMD2 = "00000000-0000-0000-0000-00000000c002";

const stock = async (p: string) =>
  Number(
    (
      await db.query<{ q: string }>(
        `SELECT coalesce((SELECT quantite FROM public.stocks_depots WHERE produit_id='${p}' AND depot_id='${DEPOT}'),0) AS q`,
      )
    ).rows[0].q,
  );
const nbMouvements = async (where = "true") =>
  Number(
    (await db.query<{ n: string }>(`SELECT count(*) AS n FROM public.stock_mouvements WHERE ${where}`))
      .rows[0].n,
  );
const lignes = async (cmd = CMD) =>
  (
    await db.query<{ produit_id: string; quantite: string }>(
      `SELECT produit_id, quantite FROM public.commande_lignes WHERE commande_id='${cmd}' ORDER BY produit_id`,
    )
  ).rows.map((r) => [r.produit_id, Number(r.quantite)]);

type L = { produit_id: string; quantite: number; prix_unitaire?: number };
const modifier = (lg: L[], cmd = CMD) =>
  db.query(`SELECT * FROM public.modifier_commande($1::uuid, $2::jsonb)`, [
    cmd,
    JSON.stringify({
      lignes: lg.map((l) => ({ prix_unitaire: 1000, designation: "x", ...l })),
    }),
  ]);
async function erreur(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Commande validée : les quantités sont déjà sorties du stock du dépôt. */
async function commandeValidee(cmd: string, lg: [string, number][], statut = "validee") {
  await db.exec(`INSERT INTO public.commandes(commande_id, reference, client_id, depot_id, statut)
                 VALUES ('${cmd}', 'CMD-${cmd.slice(-3)}', gen_random_uuid(), '${DEPOT}', '${statut}')`);
  for (const [p, q] of lg) {
    await db.exec(`INSERT INTO public.commande_lignes(commande_id, produit_id, designation, quantite, prix_unitaire)
                   VALUES ('${cmd}', '${p}', 'x', ${q}, 1000)`);
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SOCLE_SUPABASE);
  await db.exec(`
    CREATE FUNCTION public.has_permission_v2(_u uuid, _c text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE FUNCTION public.assert_permission(_c text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION public._recalc_solde_client_internal(_c uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE TABLE public.produits (produit_id uuid PRIMARY KEY, reference text, titre text NOT NULL);
    CREATE TABLE public.depots (depot_id uuid PRIMARY KEY, is_principal boolean);
    CREATE TABLE public.stocks_depots (produit_id uuid, depot_id uuid, quantite numeric NOT NULL DEFAULT 0,
      updated_at timestamptz, PRIMARY KEY (produit_id, depot_id));
    CREATE TABLE public.stock_mouvements (mouvement_id serial PRIMARY KEY, produit_id uuid, depot_id uuid, type text,
      quantite numeric, quantite_entree numeric, quantite_sortie numeric, stock_resultant numeric, origine text,
      document_id uuid, document_reference text, document_table text, user_id uuid, motif text);
    CREATE TABLE public.commandes (commande_id uuid PRIMARY KEY, reference text, client_id uuid, client_nom text,
      etablissement text, representant_nom text, telephone text, ville text, adresse text, observations text, notes text,
      depot_id uuid, statut text, type_frais_transport text, montant_frais_transport numeric,
      taux_tva numeric DEFAULT 0, remise_globale_pct numeric DEFAULT 0, nb_produits int, total_quantite int,
      total_ht_brut numeric, total_remises_lignes numeric, total_ht_net numeric, remise_globale_montant numeric,
      montant_tva numeric, montant_ttc numeric, net_a_payer numeric, montant_total numeric);
    CREATE TABLE public.commande_lignes (ligne_id serial PRIMARY KEY, commande_id uuid, produit_id uuid,
      reference_produit text, designation text, quantite numeric, prix_unitaire numeric, remise_pct numeric,
      montant_remise numeric, total_ligne numeric, total_ht_ligne numeric);
    CREATE TABLE public.factures (facture_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), commande_id uuid, client_id uuid,
      statut text, montant_paye numeric, montant_total numeric, type_frais_transport text,
      montant_frais_transport numeric, created_at timestamptz DEFAULT now());
    CREATE TABLE public.fne_factures (facture_id uuid, statut text);
    CREATE TABLE public.livsuivi_commandes (commande_id uuid, statut text);
    CREATE TABLE public.paiements (paiement_id uuid, facture_id uuid, statut text);
    CREATE TABLE public.bons_livraison (bl_id uuid, commande_id uuid, statut text);
    CREATE TABLE public.colis (bl_id uuid, commande_id uuid);
    CREATE TABLE public.proformas (commande_id uuid, statut text, updated_at timestamptz);
  `);
  for (const f of [
    "_commande_avant_validation(",
    "_commande_marchandise_partie(",
    "_commande_facture_dgi(",
    "_commande_assert_droit(",
    "modifier_commande(",
    "annuler_commande(",
  ]) {
    await db.exec(fonctionMigration(f));
  }
  await db.exec(UTILISATEUR);
});

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    TRUNCATE public.produits, public.depots, public.stocks_depots, public.stock_mouvements, public.commandes,
      public.commande_lignes, public.factures, public.livsuivi_commandes;
    INSERT INTO public.depots VALUES ('${DEPOT}', true);
    INSERT INTO public.produits VALUES
      ('${PA}', 'FABS-CI85-2', 'Mon Cahier de Cours et d''Activités d''Éducation Musicale Terminale'),
      ('${PB}', 'B-1', 'Produit B'), ('${PC}', 'C-1', 'Produit C');
  `);
});

describe("modifier_commande sur une commande validée (stock déjà sorti)", () => {
  it("version testée = migration 0139 (message réparé)", () => {
    expect(fonctionMigration("modifier_commande(")).toContain("p.titre");
  });

  it("TEST 1 / 5 : quantité inchangée, dépôt à 0 → acceptée, aucun mouvement", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 0)`);
    await modifier([{ produit_id: PA, quantite: 50, prix_unitaire: 1200 }]);
    expect(await stock(PA)).toBe(0);
    expect(await nbMouvements()).toBe(0);
  });

  it("TEST 2 : 50 → 65 sort seulement les 15 de plus", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 20)`);
    await modifier([{ produit_id: PA, quantite: 65 }]);
    expect(await stock(PA)).toBe(5);
    expect(await nbMouvements(`type='sortie' AND quantite=15`)).toBe(1);
  });

  it("TEST 3 : 50 → 35 remet 15 au stock", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 0)`);
    await modifier([{ produit_id: PA, quantite: 35 }]);
    expect(await stock(PA)).toBe(15);
    expect(await nbMouvements(`type='entree' AND quantite=15`)).toBe(1);
  });

  it("TEST 4 / cas D / cas E : plusieurs produits, ligne supprimée, produit remplacé", async () => {
    await commandeValidee(CMD, [
      [PA, 10],
      [PB, 5],
    ]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 2), ('${PC}', '${DEPOT}', 7)`);
    // A 10 → 12, B supprimé (5 remis), C ajouté (3 sortis)
    await modifier([
      { produit_id: PA, quantite: 12 },
      { produit_id: PC, quantite: 3 },
    ]);
    expect([await stock(PA), await stock(PB), await stock(PC)]).toEqual([0, 5, 4]);
    expect(await lignes()).toEqual([
      [PA, 12],
      [PC, 3],
    ]);
  });

  it("TEST 6 : hausse non couverte refusée avec produit, référence et manque ; rien n'a bougé", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 10)`);
    const msg = await erreur(modifier([{ produit_id: PA, quantite: 65 }]));
    expect(msg).toContain("Stock insuffisant pour Mon Cahier de Cours");
    expect(msg).toContain("réf. FABS-CI85-2");
    expect(msg).toContain("manque 5");
    // Transaction annulée : anciennes lignes et ancien stock intacts.
    expect(await lignes()).toEqual([[PA, 50]]);
    expect(await stock(PA)).toBe(10);
    expect(await nbMouvements()).toBe(0);
  });

  it("avant la migration 0139, ce même refus plantait sur une colonne inexistante", async () => {
    await db.exec(
      fonctionMigration("modifier_commande(", "0139_commande_modif_message_stock"),
    );
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 10)`);
    expect(await erreur(modifier([{ produit_id: PA, quantite: 65 }]))).toMatch(/designation/);
    await db.exec(fonctionMigration("modifier_commande("));
  });

  it("TEST 7 : marchandise partie (livraison commencée) → modification refusée", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.livsuivi_commandes VALUES ('${CMD}', 'en_route')`);
    expect(await erreur(modifier([{ produit_id: PA, quantite: 40 }]))).toMatch(/marchandise est partie/);
    expect(await stock(PA)).toBe(0);
  });

  it("commande en attente de validation : rien n'est sorti, aucun mouvement", async () => {
    await commandeValidee(CMD, [[PA, 50]], "en_attente_validation");
    await modifier([{ produit_id: PA, quantite: 65 }]);
    expect(await nbMouvements()).toBe(0);
  });
});

describe("annulation et commandes concurrentes", () => {
  it("TEST 8 : annulation remet le stock une seule fois", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 0)`);
    await db.query(`SELECT public.annuler_commande($1::uuid, 'test')`, [CMD]);
    expect(await stock(PA)).toBe(50);
    expect(await erreur(db.query(`SELECT public.annuler_commande($1::uuid)`, [CMD]))).toMatch(
      /déjà annulée/,
    );
    expect(await stock(PA)).toBe(50);
    expect(await nbMouvements(`origine='annulation_commande'`)).toBe(1);
  });

  it("TEST 9 : deux commandes sur le même produit → pas de sur-sortie ni stock négatif", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await commandeValidee(CMD2, [[PA, 30]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 10)`);
    await modifier([{ produit_id: PA, quantite: 58 }], CMD);
    expect(await erreur(modifier([{ produit_id: PA, quantite: 33 }], CMD2))).toMatch(/manque 1/);
    expect(await stock(PA)).toBe(2);
  });

  it("TEST 10 : chaque écart est tracé (origine, document, sens, stock résultant)", async () => {
    await commandeValidee(CMD, [[PA, 50]]);
    await db.exec(`INSERT INTO public.stocks_depots VALUES ('${PA}', '${DEPOT}', 20)`);
    await modifier([{ produit_id: PA, quantite: 60 }]);
    await modifier([{ produit_id: PA, quantite: 55 }]);
    const r = await db.query<{ type: string; quantite: string; stock_resultant: string }>(
      `SELECT type, quantite, stock_resultant FROM public.stock_mouvements
        WHERE origine='modification_commande' AND document_id='${CMD}' AND document_reference='CMD-001'
        ORDER BY mouvement_id`,
    );
    expect(r.rows.map((x) => [x.type, Number(x.quantite), Number(x.stock_resultant)])).toEqual([
      ["sortie", 10, 10],
      ["entree", 5, 15],
    ]);
  });
});
