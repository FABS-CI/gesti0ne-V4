// @vitest-environment node
// Migration 0150 : achats reçus comptabilisés, exercice rouvert refermable, création,
// activation et modification contrôlées. Vrai PostgreSQL (PGlite), données fictives.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prochainExercice } from "@/components/exercices/index/exercices-shared";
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
const F2 = "dddddddd-0000-0000-0000-000000000002";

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
const exercices = async () =>
  (
    await db.query<{ r: string }>(
      `SELECT code || ' ' || date_debut || ' ' || date_fin || ' ' || statut || CASE WHEN is_actif THEN ' *' ELSE '' END AS r
         FROM public.exercices_comptables ORDER BY date_debut`,
    )
  ).rows.map((x) => x.r);
const achat = (ref: string, date: string, montant: number, statut = "recu", f = F1) =>
  `INSERT INTO public.achats (reference, fournisseur_id, fournisseur_nom, date_achat, montant, statut, exercice_id)
   VALUES ('${ref}', '${f}', 'Imprimerie', '${date}', ${montant}, '${statut}', public._resolve_exercice_id('${date}'));`;
/** Lignes des écritures actives d'un achat. */
const lignes = async (ref: string) =>
  (
    await db.query<{ r: string }>(
      `SELECT l.numero_compte || ' ' || round(l.debit) || ' ' || round(l.credit) || ' ' || e.date_ecriture || ' ' || coalesce(x.code, '-') AS r
         FROM public.achats a
         JOIN public.ecritures_comptables e ON e.piece_ref = 'ACH:' || a.achat_id
         JOIN public.ecriture_lignes l USING (ecriture_id)
         LEFT JOIN public.exercices_comptables x ON x.exercice_id = e.exercice_id
        WHERE a.reference = '${ref}' ORDER BY 1 DESC`,
    )
  ).rows.map((x) => x.r);
const cloturer = (c: string) => `SELECT public.executer_cloture_exercice(${EX(c)}, true) AS r`;
const rouvrir = (c: string) => `SELECT public.compta_rouvrir_exercice(${EX(c)}, 'facture oubliée')`;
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
  ] as const) {
    await db.exec(fonctionMigration(f, avant));
  }
  await db.exec(`
    CREATE TRIGGER trg_ecriture_sync BEFORE INSERT OR UPDATE ON public.ecritures_comptables FOR EACH ROW EXECUTE FUNCTION public._ecriture_sync();
    CREATE TRIGGER trg_ecriture_ligne_sync BEFORE INSERT OR UPDATE ON public.ecriture_lignes FOR EACH ROW EXECUTE FUNCTION public._ecriture_ligne_sync();
    CREATE TRIGGER trg_achats_ecriture AFTER INSERT OR UPDATE OR DELETE ON public.achats FOR EACH ROW EXECUTE FUNCTION public._trg_achat_ecriture();`);
  await db.exec(TECHNIQUE + migration("0108_compta_integrite_ecritures.sql"));
  await db.exec(migration("0112_compta_cloture_exercice.sql"));
  // Exercices d'août à juillet : un clôturé, un terminé, un en cours.
  await db.exec(`DELETE FROM public.exercices_comptables;
    INSERT INTO public.exercices_comptables (libelle, code, date_debut, date_fin, statut, is_actif) VALUES
      ('2022-2023', '2022-2023', '2022-08-01', '2023-07-31', 'cloture', false),
      ('2023-2024', '2023-2024', '2023-08-01', '2024-07-31', 'ouvert', true);
    ${achat("ACH-CLOS", "2023-03-01", 100)}
    ${achat("ACH-ANCIEN", "2024-02-01", 700)}`);
  // État d'avant : aucune écriture pour un achat reçu (défaut reproduit).
  expect(await lignes("ACH-ANCIEN")).toEqual([]);
  await db.exec(migration("0150_exercices_achats_recloture_creation.sql"));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

// Chaque test repart du même état.
beforeEach(async () => {
  await db.exec("ROLLBACK");
  await db.exec(TECHNIQUE);
  await db.exec(migration("0150_exercices_achats_recloture_creation.sql")); // rejouable
  await db.exec("BEGIN");
  await db.exec(UTILISATEUR);
});

describe("0150 — achats reçus", () => {
  it("rattrape les achats reçus, une seule fois, sauf en exercice clôturé", async () => {
    expect(await lignes("ACH-ANCIEN")).toEqual([
      "601 700 0 2024-02-01 2023-2024",
      "401 0 700 2024-02-01 2023-2024",
    ]);
    expect(await lignes("ACH-CLOS")).toEqual([]);
  });

  it("un nouvel achat reçu crée l'écriture ; montant, date et suppression la mettent à jour", async () => {
    await db.exec(achat("ACH-N", "2024-03-01", 500));
    expect(await lignes("ACH-N")).toHaveLength(2);
    await db.exec(`UPDATE public.achats SET date_achat = '2024-04-02' WHERE reference = 'ACH-N'`);
    expect((await lignes("ACH-N"))[0]).toBe("601 500 0 2024-04-02 2023-2024");
    await db.exec(`UPDATE public.achats SET montant = 600 WHERE reference = 'ACH-N'`);
    expect((await lignes("ACH-N"))[0]).toBe("601 600 0 2024-04-02 2023-2024");
    await db.exec(`UPDATE public.achats SET statut = 'paye' WHERE reference = 'ACH-N'`);
    expect(await lignes("ACH-N")).toHaveLength(2);
    await db.exec(`DELETE FROM public.achats WHERE reference = 'ACH-N'`);
    expect(
      await un(`SELECT sum(debit - credit)::int AS r FROM public.ecriture_lignes l
        JOIN public.ecritures_comptables e USING (ecriture_id)
        WHERE l.numero_compte = '601' AND e.libelle LIKE '%ACH-N %'`),
    ).toBe(0);
  });

  it("le contrôle global signale un achat reçu sans écriture", async () => {
    expect(
      (
        await db.query<{ reference: string; anomalie: string }>(
          `SELECT reference, anomalie FROM public.controle_integrite_global()`,
        )
      ).rows,
    ).toEqual([{ reference: "ACH-CLOS", anomalie: "Pièce validée sans écriture" }]);
  });
});

describe("0150 — clôture et réouverture", () => {
  it("annonce les dettes fournisseurs, puis referme un exercice rouvert sans changer l'exercice en cours", async () => {
    const apercu = await un<{ blocages: { code: string; nombre: number }[] }>(
      `SELECT public.preview_cloture_exercice(${EX("2023-2024")}) AS r`,
    );
    expect(apercu.blocages.find((b) => b.code === "achats_non_payes")?.nombre).toBe(2);
    await db.exec(cloturer("2023-2024"));
    expect(await report("2024-2025")).toBe(800);

    await db.exec(rouvrir("2023-2024"));
    await db.exec(achat("ACH-OUBLI", "2024-05-01", 50));
    expect(
      await un(
        `SELECT public.preview_cloture_exercice(${EX("2023-2024")}) -> 'activation_suivant_possible' AS r`,
      ),
    ).toBe(false);
    await db.exec(cloturer("2023-2024"));
    expect(await report("2024-2025")).toBe(850);
    expect(await exercices()).toEqual([
      "2022-2023 2022-08-01 2023-07-31 cloture",
      "2023-2024 2023-08-01 2024-07-31 cloture",
      "2024-2025 2024-08-01 2025-07-31 actif *",
    ]);
  });

  it("referme même si l'exercice suivant est déjà clôturé, sans toucher à ses reports", async () => {
    await db.exec(cloturer("2023-2024"));
    await db.exec(cloturer("2024-2025"));
    const avant = await exercices();
    await db.exec(rouvrir("2023-2024"));
    await db.exec(achat("ACH-OUBLI", "2024-05-01", 50));
    await db.exec(cloturer("2023-2024"));
    expect(await exercices()).toEqual(avant);
    expect(await report("2024-2025")).toBe(800);
  });

  it("un report soldé depuis tombe à zéro ; un solde corrigé à la main reste", async () => {
    await db.exec(achat("ACH-F2", "2024-05-01", 40, "recu", F2));
    await db.exec(cloturer("2023-2024"));
    await db.exec(rouvrir("2023-2024"));
    await db.exec(`UPDATE public.achats SET statut = 'paye';
      UPDATE public.soldes_ouverture_fournisseurs SET montant = 45 WHERE fournisseur_id = '${F2}'`);
    await db.exec(cloturer("2023-2024"));
    expect(await report("2024-2025")).toBe(0);
    expect(await report("2024-2025", F2)).toBe(45);
  });
});

describe("0150 — création, activation, modification", () => {
  const creer = (c: string, d: string, f: string) =>
    `SELECT public.compta_creer_exercice('${c}', '${d}', '${f}') AS r`;
  const modifier = (ex: string, d: string, f: string, c = ex) =>
    `SELECT public.compta_modifier_exercice(${EX(ex)}, '${c}', '${d}', '${f}') AS r`;
  const suivant = creer("2024-2025", "2024-08-01", "2025-07-31");

  it("crée à la suite, et rattache les pièces déjà saisies sur la nouvelle période", async () => {
    // Saisie avant la création : rangée par défaut dans l'exercice en cours.
    await db.exec(`INSERT INTO public.factures (reference, date_facture, montant_total, exercice_id)
      VALUES ('FAC-AOUT', '2024-08-10', 10, ${EX("2023-2024")})`);
    expect(await un(suivant)).toMatchObject({ pieces_rattachees: 1 });
    expect((await exercices()).at(-1)).toBe("2024-2025 2024-08-01 2025-07-31 preparation");
    expect(
      await un(
        `SELECT exercice_id = ${EX("2024-2025")} AS r FROM public.factures WHERE reference = 'FAC-AOUT'`,
      ),
    ).toBe(true);
  });

  it("refuse trou, chevauchement, code en double, dates inversées et plus de 18 mois", async () => {
    expect(await refus(creer("X", "2024-08-02", "2025-07-31"))).toMatch(/01\/08\/2024/);
    expect(await refus(creer("X", "2024-07-31", "2025-07-31"))).toMatch(/chevauchent/);
    expect(await refus(creer("2023-2024", "2024-08-01", "2025-07-31"))).toMatch(/déjà le code/);
    expect(await refus(creer("X", "2025-07-31", "2024-08-01"))).toMatch(/après la date de début/);
    expect(await refus(creer("X", "2024-08-01", "2034-07-31"))).toMatch(/18 mois/);
  });

  it("active un seul exercice, jamais un exercice clôturé", async () => {
    await db.exec(suivant);
    await db.exec(`SELECT public.compta_activer_exercice(${EX("2024-2025")})`);
    expect((await exercices()).filter((e) => e.endsWith("*"))).toEqual([
      "2024-2025 2024-08-01 2025-07-31 actif *",
    ]);
    expect(await refus(`SELECT public.compta_activer_exercice(${EX("2022-2023")})`)).toMatch(
      /clôturé/,
    );
  });

  it("déplacer la bascule ajuste l'exercice voisin et rattache les pièces, même de plus de 24 h", async () => {
    await db.exec(suivant);
    await db.exec(achat("ACH-AOUT", "2024-08-10", 30));
    await db.exec(TECHNIQUE);
    await db.exec(`ALTER TABLE public.ecritures_comptables DISABLE TRIGGER USER;
      UPDATE public.ecritures_comptables SET created_at = now() - interval '9 days';
      ALTER TABLE public.ecritures_comptables ENABLE TRIGGER USER;`);
    await db.exec(UTILISATEUR);
    // La date de fin passe du 31 juillet au 15 août.
    expect(await un(modifier("2023-2024", "2023-08-01", "2024-08-15"))).toEqual({
      exercices_ajustes: ["2024-2025"],
      pieces_rattachees: 2,
    });
    expect((await exercices()).slice(1)).toEqual([
      "2023-2024 2023-08-01 2024-08-15 ouvert *",
      "2024-2025 2024-08-16 2025-07-31 preparation",
    ]);
    expect((await lignes("ACH-AOUT"))[0]).toBe("601 30 0 2024-08-10 2023-2024");
    // Et retour en arrière depuis l'exercice suivant.
    await db.exec(modifier("2024-2025", "2024-08-01", "2025-07-31"));
    expect((await lignes("ACH-AOUT"))[0]).toBe("601 30 0 2024-08-10 2024-2025");
    // Hors changement d'exercice, une écriture ancienne reste verrouillée.
    expect(await refus(`UPDATE public.ecritures_comptables SET libelle = 'x'`)).toMatch(/24 h/);
    expect(await un(`SELECT count(*)::int AS r FROM public.exercices_changements`)).toBe(3);
  });

  it("protège les exercices clôturés et les écritures qui resteraient sans exercice", async () => {
    expect(await refus(modifier("2022-2023", "2022-08-01", "2023-08-15"))).toMatch(/rouvrez-le/);
    expect(await refus(modifier("2023-2024", "2023-08-15", "2024-07-31"))).toMatch(
      /doit commencer le 01\/08\/2023/,
    );
    expect(await refus(modifier("2023-2024", "2023-08-01", "2024-01-31"))).toMatch(
      /hors de tout exercice/,
    );
  });

  it("réservé au Super Administrateur, et plus d'écriture directe", async () => {
    await db.exec(`INSERT INTO public.permissions_refusees VALUES ('super_admin')`);
    for (const sql of [
      suivant,
      modifier("2023-2024", "2023-08-01", "2024-07-31"),
      `SELECT public.compta_activer_exercice(${EX("2023-2024")})`,
    ])
      expect(await refus(sql)).toMatch(/Super Administrateur/);
    expect(
      await un(
        `SELECT has_table_privilege('authenticated', 'public.exercices_comptables', 'INSERT, UPDATE, DELETE') AS r`,
      ),
    ).toBe(false);
  });
});

describe("exercice proposé à la création", () => {
  it("suit le dernier exercice, sur 12 mois", () => {
    expect(prochainExercice([{ date_fin: "2027-07-31" }, { date_fin: "2026-07-31" }])).toEqual({
      exercice_id: null,
      code: "2027-2028",
      date_debut: "2027-08-01",
      date_fin: "2028-07-31",
    });
    expect(prochainExercice([{ date_fin: "2026-12-31" }]).code).toBe("2027");
    expect(prochainExercice([]).date_debut).toBe("");
  });
});
