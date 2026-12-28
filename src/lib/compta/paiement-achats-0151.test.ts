// @vitest-environment node
// Migration 0151 : paiement des achats, écriture de règlement, annulation, clôture au reste dû.
// Vrai PostgreSQL (PGlite), données fictives, anciens verrous de statut présents.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { estAchatPayable, resteAPayer } from "@/lib/achats-api";
import {
  SOCLE_SUPABASE,
  TABLES_COMPTA,
  TECHNIQUE,
  UTILISATEUR,
  fonctionMigration,
  migration,
} from "@/test/pg-migrations";

let db: PGlite;
const F1 = "dddddddd-0000-0000-0000-000000000001";

async function erreur(sql: string): Promise<string | null> {
  try {
    await db.exec(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
/** Erreur sans annuler la transaction du test. */
async function refus(sql: string) {
  await db.exec("SAVEPOINT essai");
  const e = await erreur(sql);
  await db.exec("ROLLBACK TO SAVEPOINT essai");
  return e;
}
const un = async <T>(sql: string) => (await db.query<{ r: T }>(sql)).rows[0]?.r;
const EX = (c: string) =>
  `(SELECT exercice_id FROM public.exercices_comptables WHERE code = '${c}')`;
const achat = (ref: string, date: string, montant: number, statut = "recu", f = F1) =>
  `INSERT INTO public.achats (reference, fournisseur_id, fournisseur_nom, date_achat, montant, statut, exercice_id)
   VALUES ('${ref}', '${f}', 'Imprimerie', '${date}', ${montant}, '${statut}', public._resolve_exercice_id('${date}'));`;
const ID = (ref: string) => `(SELECT achat_id FROM public.achats WHERE reference = '${ref}')`;
const payer = (ref: string, montant: number, date: string, mode = "virement", cle = "NULL") =>
  `SELECT public.payer_achat_montant(${ID(ref)}, ${montant}, '${date}', '${mode}', 'CHQ 12', ${cle}) AS r`;
const annuler = (motif = "erreur de saisie") =>
  `SELECT public.annuler_paiement_achat((SELECT paiement_achat_id FROM public.paiements_achats
     WHERE statut = 'valide' ORDER BY created_at DESC LIMIT 1), '${motif}')`;
const statut = (ref: string) =>
  un<string>(`SELECT statut AS r FROM public.achats WHERE reference = '${ref}'`);
/** Solde d'un compte (débit - crédit), toutes écritures. */
const solde = (compte: string) =>
  un<number>(
    `SELECT coalesce(sum(debit - credit), 0)::int AS r FROM public.ecriture_lignes WHERE numero_compte = '${compte}'`,
  );
const cloturer = (c: string) => `SELECT public.executer_cloture_exercice(${EX(c)}, true) AS r`;
const report = (c: string, f = F1) =>
  un<string>(
    `SELECT montant::int AS r FROM public.soldes_ouverture_fournisseurs WHERE fournisseur_id = '${f}' AND exercice_id = ${EX(c)}`,
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    SOCLE_SUPABASE +
      TABLES_COMPTA +
      `
    CREATE FUNCTION public.is_global_scope(_u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT public.has_permission(_u, 'super_admin') $$;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    CREATE TABLE public.plan_comptable (compte_id uuid, numero text, libelle text);
    CREATE TABLE public.clients (client_id uuid PRIMARY KEY, nom text);
    CREATE TABLE public.factures (facture_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text,
      client_id uuid, date_facture date, montant_total numeric, statut text DEFAULT 'emise', exercice_id uuid);
    CREATE TABLE public.paiements (paiement_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text,
      date_paiement date, montant numeric, statut text, exercice_id uuid);
    CREATE TABLE public.achats (achat_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text,
      fournisseur_id uuid, fournisseur_nom text, date_achat date, montant numeric, statut text, exercice_id uuid);
    CREATE TABLE public.soldes_ouverture_clients (client_id uuid, exercice_id uuid, montant numeric);
    CREATE TABLE public.soldes_ouverture_fournisseurs (fournisseur_id uuid, exercice_id uuid, montant numeric,
      updated_at timestamptz DEFAULT now());
    CREATE TABLE public.exercice_cloture_journal (exercice_source_id uuid, exercice_cible_id uuid,
      date_cloture timestamptz, cloture_par text, nb_clients_reportes int, montant_total_clients numeric,
      nb_fournisseurs_reportes int, montant_total_fournisseurs numeric, details jsonb);
    CREATE TABLE public.numerotation_compteurs (type_doc text, annee int, dernier_numero int,
      updated_at timestamptz, PRIMARY KEY (type_doc, annee));
    CREATE FUNCTION public._raise_bad_transition(_m text, _a text, _b text) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Transition % interdite : % -> %', _m, _a, _b; END $$;
    CREATE TABLE public.transactions (transaction_id uuid, reference text, montant numeric, statut text,
      categorie text, date_transaction date, exercice_id uuid);
    CREATE FUNCTION public.paie_controle_ecarts()
      RETURNS TABLE(anomalie text, bulletin_id uuid, reference text, montant_bulletin numeric, montant_ecritures numeric)
      LANGUAGE sql AS $$ SELECT NULL::text, NULL::uuid, NULL::text, NULL::numeric, NULL::numeric WHERE false $$;
  `,
  );
  for (const [f, avant] of [
    ["_resolve_exercice_id("],
    ["_journal_id("],
    ["_ecriture_sync("],
    ["_ecriture_ligne_sync("],
    ["generate_ecriture_achat(", "0150_"],
    ["_trg_achat_ecriture(", "0150_"],
    ["_compte_mode_paiement("],
    ["_next_ref("],
    ["guard_achat_status("],
    ["trg_guard_statut_achats("],
  ] as const) {
    await db.exec(fonctionMigration(f, avant));
  }
  await db.exec(`
    CREATE TRIGGER trg_ecriture_sync BEFORE INSERT OR UPDATE ON public.ecritures_comptables FOR EACH ROW EXECUTE FUNCTION public._ecriture_sync();
    CREATE TRIGGER trg_ecriture_ligne_sync BEFORE INSERT OR UPDATE ON public.ecriture_lignes FOR EACH ROW EXECUTE FUNCTION public._ecriture_ligne_sync();
    CREATE TRIGGER trg_achats_ecriture AFTER INSERT OR UPDATE OR DELETE ON public.achats FOR EACH ROW EXECUTE FUNCTION public._trg_achat_ecriture();
    CREATE TRIGGER trg_guard_achat_status BEFORE UPDATE ON public.achats FOR EACH ROW EXECUTE FUNCTION public.guard_achat_status();
    CREATE TRIGGER trg_guard_statut_achats BEFORE UPDATE OF statut ON public.achats FOR EACH ROW EXECUTE FUNCTION public.trg_guard_statut_achats();`);
  await db.exec(TECHNIQUE + migration("0108_compta_integrite_ecritures.sql"));
  await db.exec(migration("0112_compta_cloture_exercice.sql"));
  // Exercices d'août à juillet : un clôturé, un terminé, un en cours.
  await db.exec(`DELETE FROM public.exercices_comptables;
    INSERT INTO public.exercices_comptables (libelle, code, date_debut, date_fin, statut, is_actif) VALUES
      ('2022-2023', '2022-2023', '2022-08-01', '2023-07-31', 'cloture', false),
      ('2023-2024', '2023-2024', '2023-08-01', '2024-07-31', 'ouvert', true);
    ${achat("ACH-CLOS", "2023-03-01", 100)}
    ${achat("ACH-ANCIEN", "2024-02-01", 700)}`);
  await db.exec(migration("0150_exercices_achats_recloture_creation.sql"));
  // Défaut reproduit : l'ancien verrou refuse « recu » -> « paye ».
  expect(
    await erreur("UPDATE public.achats SET statut = 'paye' WHERE reference = 'ACH-ANCIEN'"),
  ).toMatch(/interdite/);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

// Chaque test repart du même état.
beforeEach(async () => {
  await db.exec("ROLLBACK");
  await db.exec(TECHNIQUE);
  await db.exec(migration("0151_paiement_achats.sql")); // rejouable
  await db.exec("BEGIN");
  await db.exec(UTILISATEUR);
});

describe("0151 — payer un achat", () => {
  it("solde l'achat et crée l'écriture de règlement équilibrée, au bon compte", async () => {
    expect(await solde("401")).toBe(-700);
    expect(await un(payer("ACH-ANCIEN", 700, "2024-03-01"))).toMatchObject({ reste: 0 });
    expect(await statut("ACH-ANCIEN")).toBe("paye");
    expect(await solde("401")).toBe(0);
    expect(await solde("521")).toBe(-700);
    expect(
      await un(`SELECT journal || ' ' || date_ecriture || ' ' || (exercice_id = ${EX("2023-2024")}) AS r
        FROM public.ecritures_comptables WHERE piece_ref LIKE 'PAC:%'`),
    ).toBe("BAN 2024-03-01 true");
    expect(await refus(payer("ACH-ANCIEN", 1, "2024-03-01"))).toMatch(/déjà payé/);
  });

  it("accepte un acompte puis le reste ; espèces en caisse, mobile money en 585", async () => {
    await db.exec(payer("ACH-ANCIEN", 300, "2024-03-01", "especes"));
    expect(await statut("ACH-ANCIEN")).toBe("recu");
    expect(await refus(payer("ACH-ANCIEN", 401, "2024-03-02"))).toMatch(/reste à payer 400/);
    await db.exec(payer("ACH-ANCIEN", 400, "2024-03-02", "mobile_money"));
    expect(await statut("ACH-ANCIEN")).toBe("paye");
    expect([await solde("571"), await solde("585"), await solde("401")]).toEqual([-300, -400, 0]);
  });

  it("un double clic n'enregistre qu'un paiement", async () => {
    const cle = "'eeeeeeee-0000-0000-0000-000000000001'";
    const a = await un<{ reference: string }>(
      payer("ACH-ANCIEN", 100, "2024-03-01", "cheque", cle),
    );
    const b = await un<{ reference: string }>(
      payer("ACH-ANCIEN", 100, "2024-03-01", "cheque", cle),
    );
    expect(b.reference).toBe(a.reference);
    expect(await un(`SELECT count(*)::int AS r FROM public.paiements_achats`)).toBe(1);
  });

  it("refuse montant nul, date future, exercice clôturé ou absent, moyen inconnu, achat non reçu", async () => {
    expect(await refus(payer("ACH-ANCIEN", 0, "2024-03-01"))).toMatch(/Montant invalide/);
    expect(await refus(payer("ACH-ANCIEN", 1, "2999-01-01"))).toMatch(/future/);
    expect(await refus(payer("ACH-ANCIEN", 1, "2023-03-01"))).toMatch(/clôturé/);
    expect(await refus(payer("ACH-ANCIEN", 1, "2025-03-01"))).toMatch(/Aucun exercice/);
    expect(await refus(payer("ACH-ANCIEN", 1, "2024-03-01", "troc"))).toMatch(/Moyen/);
    await db.exec(achat("ACH-CMD", "2024-03-01", 10, "commande"));
    expect(await refus(payer("ACH-CMD", 10, "2024-03-01"))).toMatch(/Seul un achat reçu/);
  });

  it("exige les droits, et le statut payé ne se pose pas à la main", async () => {
    expect(
      await refus(`UPDATE public.achats SET statut = 'paye' WHERE reference = 'ACH-ANCIEN'`),
    ).toMatch(/enregistrant son paiement/);
    await db.exec(payer("ACH-ANCIEN", 100, "2024-03-01"));
    await db.exec(
      `INSERT INTO public.permissions_refusees VALUES ('achats.payer'), ('paiements.annuler')`,
    );
    expect(await refus(payer("ACH-ANCIEN", 1, "2024-03-01"))).toMatch(/achats.payer/);
    expect(await refus(annuler())).toMatch(/paiements.annuler/);
    expect(
      await un(
        `SELECT has_table_privilege('authenticated', 'public.paiements_achats', 'INSERT, UPDATE, DELETE') AS r`,
      ),
    ).toBe(false);
  });
});

describe("0151 — annuler, protéger, clôturer", () => {
  it("l'annulation contre-passe l'écriture et rouvre l'achat, qui se repaie", async () => {
    await db.exec(payer("ACH-ANCIEN", 700, "2024-03-01"));
    expect(await refus(annuler(""))).toMatch(/Motif/);
    await db.exec(annuler());
    expect(await statut("ACH-ANCIEN")).toBe("recu");
    expect([await solde("401"), await solde("521")]).toEqual([-700, 0]);
    await db.exec(payer("ACH-ANCIEN", 700, "2024-04-01"));
    expect(await statut("ACH-ANCIEN")).toBe("paye");
  });

  it("un achat payé, même en partie, ne change ni de montant ni de fournisseur et ne se supprime pas", async () => {
    await db.exec(payer("ACH-ANCIEN", 100, "2024-03-01"));
    for (const sql of [
      `UPDATE public.achats SET montant = 50 WHERE reference = 'ACH-ANCIEN'`,
      `UPDATE public.achats SET fournisseur_id = gen_random_uuid() WHERE reference = 'ACH-ANCIEN'`,
      `DELETE FROM public.achats WHERE reference = 'ACH-ANCIEN'`,
    ])
      expect(await refus(sql)).toMatch(/annulez d'abord le paiement/);
    expect(
      await refus(`UPDATE public.achats SET fournisseur_nom = 'x' WHERE reference = 'ACH-ANCIEN'`),
    ).toBeNull();
  });

  it("reporte le reste dû à la date de clôture, paiement postérieur non déduit", async () => {
    await db.exec(`SELECT public.compta_creer_exercice('2024-2025', '2024-08-01', '2025-07-31')`);
    await db.exec(payer("ACH-ANCIEN", 300, "2024-03-01"));
    await db.exec(payer("ACH-ANCIEN", 400, "2024-09-01")); // après le 31/07/2024
    const apercu = await un<{ blocages: { code: string; severite: string }[] }>(
      `SELECT public.preview_cloture_exercice(${EX("2023-2024")}) AS r`,
    );
    expect(apercu.blocages.filter((b) => b.severite === "error")).toEqual([]);
    await db.exec(cloturer("2023-2024"));
    // 100 (exercice 2022-2023, jamais payé) + 400.
    expect(await report("2024-2025")).toBe(500);
  });

  it("le contrôle global suit les paiements ; leur écriture ne se neutralise pas à part", async () => {
    await db.exec(payer("ACH-ANCIEN", 300, "2024-03-01"));
    const controle = () =>
      un<string>(`SELECT string_agg(reference, ',') AS r FROM public.controle_integrite_global()`);
    expect(await controle()).toBe("ACH-CLOS");
    expect(
      await refus(`SELECT public.compta_neutraliser_ecriture(
        (SELECT ecriture_id FROM public.ecritures_comptables WHERE piece_ref LIKE 'PAC:%'), 'essai')`),
    ).toMatch(/générée par une pièce/);
  });
});

describe("reste à payer (écran)", () => {
  it("au centime, jamais négatif ; seuls les achats reçus se paient", () => {
    expect(resteAPayer(700, [{ montant: 300 }])).toBe(400);
    expect(resteAPayer(0.3, [{ montant: 0.1 }, { montant: 0.2 }])).toBe(0);
    expect(resteAPayer(100, [{ montant: 150 }])).toBe(0);
    expect(["brouillon", "commande", "recu", "paye", "annule"].filter(estAchatPayable)).toEqual([
      "recu",
    ]);
  });
});
