// @vitest-environment node
// 0147 : commandes fournisseurs et réceptions multiples (base PGlite jetable, SQL réel
// des migrations). Les 8 tests demandés le 11/12/2026, plus les protections.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SOCLE_SUPABASE, UTILISATEUR, fonctionMigration, migration } from "@/test/pg-migrations";

let db: PGlite;
const DEPOT = "00000000-0000-0000-0000-0000000000d1";
const FOURN = "00000000-0000-0000-0000-0000000000f1";
const PA = "00000000-0000-0000-0000-0000000000a1";
const PB = "00000000-0000-0000-0000-0000000000a2";

async function erreur(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

type Achat = {
  achat_id: string;
  reference: string;
  statut: string;
  montant: string;
  total_quantite: number;
};

async function rpc(fn: string, payload: unknown): Promise<Achat> {
  const r = await db.query<Achat>(`SELECT * FROM public.${fn}($1::jsonb)`, [
    JSON.stringify(payload),
  ]);
  return r.rows[0]!;
}
async function valider(id: string): Promise<Achat> {
  return (await db.query<Achat>(`SELECT * FROM public.valider_reception($1::uuid)`, [id])).rows[0]!;
}
const stock = async (p = PA) =>
  Number(
    (
      await db.query<{ q: string }>(
        `SELECT coalesce((SELECT quantite FROM public.stocks_depots WHERE produit_id=$1 AND depot_id=$2),0) AS q`,
        [p, DEPOT],
      )
    ).rows[0]!.q,
  );
const nbMouvements = async () =>
  Number(
    (await db.query<{ n: string }>(`SELECT count(*) AS n FROM public.stock_mouvements`)).rows[0]!.n,
  );
const suivi = async (id: string) =>
  (
    await db.query<{
      quantite_commandee: number;
      quantite_recue: number;
      reste_a_recevoir: number;
      etat_reception: string;
      nb_receptions: number;
    }>(
      `SELECT quantite_commandee, quantite_recue, reste_a_recevoir, etat_reception, nb_receptions
         FROM public.v_commandes_fournisseurs_suivi WHERE achat_id = $1`,
      [id],
    )
  ).rows[0]!;

const commande = (
  lignes: Array<{
    produit_id: string;
    quantite: number;
    prix_unitaire?: number;
    remise_pct?: number;
  }>,
) =>
  rpc("creer_commande_fournisseur", {
    fournisseur_id: FOURN,
    depot_id: DEPOT,
    date_achat: "2026-12-11",
    lignes: lignes.map((l) => ({
      designation: `Produit ${l.produit_id.slice(-2)}`,
      prix_unitaire: 1000,
      ...l,
    })),
  });
const reception = (
  commandeId: string,
  lignes: Array<{ produit_id: string; quantite: number }>,
  valider = true,
) =>
  rpc("enregistrer_reception", {
    commande_achat_id: commandeId,
    date_achat: "2026-12-11",
    valider,
    lignes,
  });

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SOCLE_SUPABASE);
  await db.exec(`
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"email":"test@fabs.ci"}'::jsonb $$;
    CREATE FUNCTION public.rbac3_can(_c text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE FUNCTION public._current_user_display_name() RETURNS text LANGUAGE sql AS $$ SELECT 'Testeur'::text $$;
    CREATE TABLE public.user_depots (user_id uuid, depot_id uuid);
    CREATE TABLE public.exercices_comptables (exercice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      date_debut date, date_fin date, statut text);
    INSERT INTO public.exercices_comptables (date_debut, date_fin, statut) VALUES ('2026-01-01', '2026-12-31', 'actif');
    CREATE TABLE public.numerotation_compteurs (type_doc text, annee int, dernier_numero int NOT NULL DEFAULT 0,
      updated_at timestamptz, PRIMARY KEY (type_doc, annee));
    CREATE TABLE public.fournisseurs (fournisseur_id uuid PRIMARY KEY, raison_sociale text);
    CREATE TABLE public.produits (produit_id uuid PRIMARY KEY, reference text, titre text);
    CREATE TABLE public.stocks_depots (produit_id uuid, depot_id uuid, quantite numeric NOT NULL DEFAULT 0 CHECK (quantite >= 0),
      updated_at timestamptz, PRIMARY KEY (produit_id, depot_id));
    CREATE TABLE public.stock_mouvements (mouvement_id serial PRIMARY KEY, produit_id uuid, depot_id uuid, type text,
      quantite numeric, quantite_entree numeric, quantite_sortie numeric, stock_resultant numeric, origine text,
      document_id uuid, motif text, user_id uuid, user_nom text);
    CREATE TABLE public.achats (achat_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text NOT NULL UNIQUE,
      fournisseur_id uuid, fournisseur_nom text, libelle text NOT NULL, montant numeric NOT NULL DEFAULT 0,
      statut text NOT NULL DEFAULT 'brouillon', date_achat date NOT NULL DEFAULT current_date, notes text,
      reference_fournisseur text, total_quantite int NOT NULL DEFAULT 0, depot_id uuid, exercice_id uuid,
      created_by uuid, created_by_nom text, idempotency_key text UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.achat_lignes (ligne_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      achat_id uuid NOT NULL REFERENCES public.achats(achat_id) ON DELETE CASCADE, produit_id uuid,
      reference_produit text, designation text NOT NULL DEFAULT '', quantite int NOT NULL DEFAULT 0,
      prix_unitaire numeric NOT NULL DEFAULT 0, remise_pct numeric NOT NULL DEFAULT 0, total_ligne numeric NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now());
  `);
  for (const f of [
    "_next_ref(",
    "_achat_set_reference(",
    "ajuster_stock_depot(",
    "_raise_bad_transition(",
  ]) {
    await db.exec(fonctionMigration(f));
  }
  await db.exec(`
    CREATE TRIGGER trg_achats_set_reference BEFORE INSERT ON public.achats
      FOR EACH ROW EXECUTE FUNCTION public._achat_set_reference();
  `);
  await db.exec(migration("0147_approvisionnements_commandes_receptions.sql"));
  // Les deux gardes de statut, telles que les migrations les créent.
  await db.exec(`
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
    ALTER TABLE public.achats DISABLE TRIGGER USER;
    ALTER TABLE public.achat_lignes DISABLE TRIGGER USER;
    TRUNCATE public.achat_lignes, public.achats, public.stocks_depots, public.stock_mouvements,
      public.fournisseurs, public.produits, public.numerotation_compteurs, public.permissions_refusees;
    ALTER TABLE public.achats ENABLE TRIGGER USER;
    ALTER TABLE public.achat_lignes ENABLE TRIGGER USER;
    INSERT INTO public.fournisseurs VALUES ('${FOURN}', 'ÉDITIONS SUPERNOVA');
    INSERT INTO public.produits VALUES ('${PA}', 'FABS-CI30', 'Manuel A'), ('${PB}', 'FABS-CI31', 'Cahier B');
  `);
});

describe("0147 — tests demandés", () => {
  it("TEST 1 : réception complète → COMPLÈTE", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    expect(c.reference).toMatch(/^CF-\d{4}-00001$/);
    expect(c.statut).toBe("commande");
    expect(await stock()).toBe(0); // une commande ne touche jamais au stock
    const r = await reception(c.achat_id, [{ produit_id: PA, quantite: 5005 }]);
    expect(r.statut).toBe("recu");
    expect(r.reference).toMatch(/^APP-/);
    expect(await stock()).toBe(5005);
    expect(await suivi(c.achat_id)).toEqual({
      quantite_commandee: 5005,
      quantite_recue: 5005,
      reste_a_recevoir: 0,
      etat_reception: "complete",
      nb_receptions: 1,
    });
  });

  it("TEST 2 : réception partielle → PARTIELLE, reste 2 005", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    expect((await suivi(c.achat_id)).etat_reception).toBe("en_attente");
    await reception(c.achat_id, [{ produit_id: PA, quantite: 3000 }]);
    expect(await suivi(c.achat_id)).toMatchObject({
      quantite_recue: 3000,
      reste_a_recevoir: 2005,
      etat_reception: "partielle",
    });
    expect(await stock()).toBe(3000);
  });

  it("TEST 3 : deuxième réception → COMPLÈTE ; commandé et déjà reçu figés sur chaque bon", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    const r1 = await reception(c.achat_id, [{ produit_id: PA, quantite: 3000 }]);
    const r2 = await reception(c.achat_id, [{ produit_id: PA, quantite: 2005 }]);
    expect(await suivi(c.achat_id)).toMatchObject({
      quantite_recue: 5005,
      reste_a_recevoir: 0,
      etat_reception: "complete",
      nb_receptions: 2,
    });
    expect(await stock()).toBe(5005);
    const lignes = await db.query<{
      achat_id: string;
      quantite: number;
      quantite_commandee: number;
      quantite_deja_recue: number;
    }>(
      `SELECT achat_id, quantite, quantite_commandee, quantite_deja_recue FROM public.achat_lignes WHERE achat_id IN ($1, $2)`,
      [r1.achat_id, r2.achat_id],
    );
    const parId = Object.fromEntries(lignes.rows.map((l) => [l.achat_id, l]));
    expect(parId[r1.achat_id]).toMatchObject({
      quantite: 3000,
      quantite_commandee: 5005,
      quantite_deja_recue: 0,
    });
    expect(parId[r2.achat_id]).toMatchObject({
      quantite: 2005,
      quantite_commandee: 5005,
      quantite_deja_recue: 3000,
    });
  });

  it("TEST 4 : dépassement bloqué (3 000 reçus + 2 500 > 5 005), rien ne bouge", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    await reception(c.achat_id, [{ produit_id: PA, quantite: 3000 }]);
    const avant = await nbMouvements();
    expect(await erreur(reception(c.achat_id, [{ produit_id: PA, quantite: 2500 }]))).toMatch(
      /dépasse la commande \(commandé 5005, déjà reçu 3000, reçu aujourd'hui 2500, reste 2005\)/,
    );
    expect(await stock()).toBe(3000);
    expect(await nbMouvements()).toBe(avant);
    expect((await suivi(c.achat_id)).quantite_recue).toBe(3000);
  });

  it("TEST 5 : brouillon → aucun mouvement de stock, aucune quantité comptée", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    const b = await reception(c.achat_id, [{ produit_id: PA, quantite: 3000 }], false);
    expect(b.statut).toBe("brouillon");
    expect(await stock()).toBe(0);
    expect(await nbMouvements()).toBe(0);
    expect(await suivi(c.achat_id)).toMatchObject({
      quantite_recue: 0,
      etat_reception: "en_attente",
      nb_receptions: 0,
    });
    // Validation plus tard : le stock entre à ce moment-là.
    await valider(b.achat_id);
    expect(await stock()).toBe(3000);
  });

  it("TEST 6 : double validation → aucun deuxième mouvement", async () => {
    const c = await commande([{ produit_id: PA, quantite: 5005 }]);
    const b = await reception(c.achat_id, [{ produit_id: PA, quantite: 1000 }], false);
    await valider(b.achat_id);
    const n = await nbMouvements();
    expect(await erreur(valider(b.achat_id))).toMatch(/déjà traitée \(statut recu\)/);
    expect(await stock()).toBe(1000);
    expect(await nbMouvements()).toBe(n);
  });

  it("TEST 7 : approvisionnement direct (sans commande), quantité prévue saisie", async () => {
    const r = await rpc("enregistrer_reception", {
      fournisseur_id: FOURN,
      depot_id: DEPOT,
      valider: true,
      lignes: [
        {
          produit_id: PA,
          designation: "Manuel A",
          quantite: 800,
          quantite_commandee: 1000,
          prix_unitaire: 500,
          remise_pct: 10,
        },
      ],
    });
    expect(r.statut).toBe("recu");
    expect(Number(r.montant)).toBe(360000);
    expect(await stock()).toBe(800);
    const l = (
      await db.query<{ quantite_commandee: number; quantite_deja_recue: number }>(
        `SELECT quantite_commandee, quantite_deja_recue FROM public.achat_lignes WHERE achat_id = $1`,
        [r.achat_id],
      )
    ).rows[0];
    expect(l).toEqual({ quantite_commandee: 1000, quantite_deja_recue: 0 });
    // Sans quantité prévue : prévue = reçue.
    const r2 = await rpc("enregistrer_reception", {
      fournisseur_id: FOURN,
      depot_id: DEPOT,
      valider: true,
      lignes: [{ produit_id: PB, designation: "Cahier B", quantite: 40, prix_unitaire: 100 }],
    });
    const l2 = (
      await db.query<{ quantite_commandee: number }>(
        `SELECT quantite_commandee FROM public.achat_lignes WHERE achat_id = $1`,
        [r2.achat_id],
      )
    ).rows[0];
    expect(l2?.quantite_commandee).toBe(40);
  });

  it("TEST 8 : plusieurs produits, calculs indépendants et totaux", async () => {
    const c = await commande([
      { produit_id: PA, quantite: 5005, prix_unitaire: 1000 },
      { produit_id: PB, quantite: 200, prix_unitaire: 500, remise_pct: 10 },
    ]);
    expect(Number(c.montant)).toBe(5005 * 1000 + 200 * 450);
    // Prix envoyé par l'écran ignoré : ceux de la commande s'appliquent.
    const r = await rpc("enregistrer_reception", {
      commande_achat_id: c.achat_id,
      valider: true,
      lignes: [
        { produit_id: PA, quantite: 3000, prix_unitaire: 1 },
        { produit_id: PB, quantite: 200 },
      ],
    });
    expect(Number(r.montant)).toBe(3000 * 1000 + 200 * 450);
    expect(r.total_quantite).toBe(3200);
    expect(await stock(PA)).toBe(3000);
    expect(await stock(PB)).toBe(200);
    const lignes = await db.query<{
      produit_id: string;
      quantite_recue: number;
      reste_a_recevoir: number;
    }>(
      `SELECT produit_id, quantite_recue, reste_a_recevoir FROM public.v_commande_fournisseur_lignes
        WHERE commande_achat_id = $1 ORDER BY produit_id`,
      [c.achat_id],
    );
    expect(lignes.rows).toEqual([
      { produit_id: PA, quantite_recue: 3000, reste_a_recevoir: 2005 },
      { produit_id: PB, quantite_recue: 200, reste_a_recevoir: 0 },
    ]);
    expect(await suivi(c.achat_id)).toMatchObject({
      quantite_commandee: 5205,
      quantite_recue: 3200,
      etat_reception: "partielle",
    });
  });
});

describe("0147 — protections", () => {
  it("quantités négatives, nulles, non entières ou produit hors commande refusés", async () => {
    const c = await commande([{ produit_id: PA, quantite: 100 }]);
    expect(await erreur(reception(c.achat_id, [{ produit_id: PA, quantite: -5 }]))).toMatch(
      /négative/,
    );
    expect(await erreur(reception(c.achat_id, [{ produit_id: PA, quantite: 0 }]))).toMatch(
      /au moins une quantité reçue/,
    );
    expect(await erreur(reception(c.achat_id, [{ produit_id: PA, quantite: 2.5 }]))).toMatch(
      /non entière/,
    );
    expect(await erreur(reception(c.achat_id, [{ produit_id: PB, quantite: 1 }]))).toMatch(
      /absent de la commande/,
    );
    expect(await erreur(commande([{ produit_id: PA, quantite: 0 }]))).toMatch(/supérieure à 0/);
    expect(
      await erreur(
        commande([
          { produit_id: PA, quantite: 1 },
          { produit_id: PA, quantite: 2 },
        ]),
      ),
    ).toMatch(/deux fois/);
    expect(await stock()).toBe(0);
  });

  it("une réception validée ne se modifie plus et ne se supprime pas ; payer reste possible", async () => {
    const c = await commande([{ produit_id: PA, quantite: 100 }]);
    const r = await reception(c.achat_id, [{ produit_id: PA, quantite: 60 }]);
    expect(
      await erreur(
        db.exec(`UPDATE public.achat_lignes SET quantite = 99 WHERE achat_id = '${r.achat_id}'`),
      ),
    ).toMatch(/ne peuvent plus être modifiées/);
    expect(
      await erreur(
        db.exec(
          `UPDATE public.achats SET depot_id = gen_random_uuid() WHERE achat_id = '${r.achat_id}'`,
        ),
      ),
    ).toMatch(/ne peut plus être modifiée/);
    expect(
      await erreur(db.exec(`DELETE FROM public.achats WHERE achat_id = '${r.achat_id}'`)),
    ).toMatch(/ne peut pas être supprimée/);
    expect(
      await erreur(
        rpc("enregistrer_reception", {
          achat_id: r.achat_id,
          commande_achat_id: c.achat_id,
          lignes: [{ produit_id: PA, quantite: 1 }],
        }),
      ),
    ).toMatch(/déjà validée/);
    // Le garde 0147 laisse passer recu → paye (seul le statut change). Le garde
    // trg_guard_statut_achats, antérieur, le refuse encore (défaut N4, hors de ce lot) :
    // on le neutralise ici pour vérifier seulement la règle 0147.
    await db.exec(`ALTER TABLE public.achats DISABLE TRIGGER trg_guard_statut_achats;
                   UPDATE public.achats SET statut = 'paye' WHERE achat_id = '${r.achat_id}';
                   ALTER TABLE public.achats ENABLE TRIGGER trg_guard_statut_achats;`);
    expect((await suivi(c.achat_id)).quantite_recue).toBe(60); // payée : toujours comptée
  });

  it("commande réceptionnée : lignes figées, suppression et annulation refusées", async () => {
    const c = await commande([{ produit_id: PA, quantite: 100 }]);
    await reception(c.achat_id, [{ produit_id: PA, quantite: 10 }]);
    expect(
      await erreur(
        db.exec(`UPDATE public.achat_lignes SET quantite = 5 WHERE achat_id = '${c.achat_id}'`),
      ),
    ).toMatch(/déjà réceptionnée/);
    expect(
      await erreur(db.exec(`DELETE FROM public.achats WHERE achat_id = '${c.achat_id}'`)),
    ).toMatch(/réceptions y sont rattachées/);
    expect(
      await erreur(db.query(`SELECT public.annuler_commande_fournisseur('${c.achat_id}')`)),
    ).toMatch(/déjà réceptionnée en partie/);
  });

  it("annuler une commande non réceptionnée : ses brouillons sont annulés, plus aucune réception possible", async () => {
    const c = await commande([{ produit_id: PA, quantite: 100 }]);
    const b = await reception(c.achat_id, [{ produit_id: PA, quantite: 10 }], false);
    await db.query(`SELECT public.annuler_commande_fournisseur('${c.achat_id}')`);
    const statuts = await db.query<{ achat_id: string; statut: string }>(
      `SELECT achat_id, statut FROM public.achats WHERE achat_id IN ($1, $2)`,
      [c.achat_id, b.achat_id],
    );
    expect(statuts.rows.every((s) => s.statut === "annule")).toBe(true);
    expect(await erreur(reception(c.achat_id, [{ produit_id: PA, quantite: 10 }]))).toMatch(
      /statut annule/,
    );
    expect(await erreur(valider(b.achat_id))).toMatch(/déjà traitée/);
    expect(await stock()).toBe(0);
  });

  it("brouillon modifiable puis validé ; deux brouillons concurrents ne dépassent pas la commande", async () => {
    const c = await commande([{ produit_id: PA, quantite: 100 }]);
    const b1 = await reception(c.achat_id, [{ produit_id: PA, quantite: 70 }], false);
    const b2 = await reception(c.achat_id, [{ produit_id: PA, quantite: 70 }], false);
    await rpc("enregistrer_reception", {
      achat_id: b1.achat_id,
      commande_achat_id: c.achat_id,
      lignes: [{ produit_id: PA, quantite: 60 }],
    });
    await valider(b1.achat_id);
    expect(await erreur(valider(b2.achat_id))).toMatch(/dépasse la commande/);
    expect(await stock()).toBe(60);
  });

  it("permission achats.creer exigée ; idempotence : un double envoi ne crée qu'une réception", async () => {
    await db.exec(`INSERT INTO public.permissions_refusees VALUES ('achats.creer')`);
    expect(await erreur(commande([{ produit_id: PA, quantite: 1 }]))).toMatch(/Permission refusée/);
    await db.exec(`DELETE FROM public.permissions_refusees`);
    const p = {
      fournisseur_id: FOURN,
      depot_id: DEPOT,
      valider: true,
      idempotency_key: "k-1",
      lignes: [{ produit_id: PA, designation: "A", quantite: 5, prix_unitaire: 1 }],
    };
    const r1 = await rpc("enregistrer_reception", p);
    const r2 = await rpc("enregistrer_reception", p);
    expect(r2.achat_id).toBe(r1.achat_id);
    expect(await stock()).toBe(5);
  });

  it("les transitions existantes des gardes de statut sont conservées", () => {
    const sql = migration("0147_approvisionnements_commandes_receptions.sql");
    for (const t of [
      "('brouillon','commande')",
      "('brouillon','annule')",
      "('commande','recu')",
      "('commande','annule')",
      "('recu','paye')",
    ]) {
      expect(sql).toContain(t);
    }
    for (const t of [
      "(OLD.statut = 'brouillon'    AND NEW.statut = 'confirmee')",
      "(OLD.statut = 'confirmee'    AND NEW.statut = 'receptionnee')",
      "(OLD.statut = 'receptionnee' AND NEW.statut = 'cloturee')",
      "IF NEW.statut = 'annulee' AND OLD.statut <> 'cloturee' THEN RETURN NEW; END IF;",
    ]) {
      expect(sql).toContain(t);
    }
  });
});
