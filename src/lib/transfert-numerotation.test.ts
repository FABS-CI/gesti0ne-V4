// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SOCLE_SUPABASE, fonctionMigration, migration } from "@/test/pg-migrations";

const MIGRATION = "0145_numerotation_transferts_et_unicite_documents.sql";
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SOCLE_SUPABASE);
  await db.exec(`
    CREATE TABLE public.numerotation_compteurs (
      type_doc text NOT NULL, annee integer NOT NULL, dernier_numero integer NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (type_doc, annee));
    CREATE TABLE public.bulletins_paie (reference text);
    CREATE TABLE public.tournees (reference text);
    CREATE TABLE public.transferts (numero text);
    CREATE TABLE public.approvisionnements (reference text);
    CREATE TABLE public.factures (reference text);
  `);
  await db.exec(fonctionMigration("_next_ref("));
  await db.exec(migration(MIGRATION));
});

afterAll(async () => {
  await db.close();
});

describe("numérotation annuelle des transferts", () => {
  it("attribue dans la base une séquence indépendante et ignore le numéro fourni par le navigateur", async () => {
    const annee = new Date().getFullYear();
    await db.query(`SELECT public._next_ref('FAC', 'public.factures'::regclass, 'reference')`);
    const first = await db.query<{ numero: string }>(
      "INSERT INTO public.transferts(numero) VALUES (NULL) RETURNING numero",
    );
    const second = await db.query<{ numero: string }>(
      "INSERT INTO public.transferts(numero) VALUES ('TR-1999-9999') RETURNING numero",
    );
    expect(first.rows[0]?.numero).toBe(`TR-${annee}-00001`);
    expect(second.rows[0]?.numero).toBe(`TR-${annee}-00002`);
  });
});

describe("unicité des références en base", () => {
  it.each([
    ["bulletins_paie", "reference"],
    ["tournees", "reference"],
    ["approvisionnements", "reference"],
  ])("%s refuse un doublon", async (table, colonne) => {
    await db.exec(`DELETE FROM public.${table}`);
    await db.exec(`INSERT INTO public.${table}(${colonne}) VALUES ('DOC-2026-00001')`);
    await expect(
      db.exec(`INSERT INTO public.${table}(${colonne}) VALUES ('DOC-2026-00001')`),
    ).rejects.toThrow(/duplicate key|dupliqu/i);
  });

  it("transferts refuse aussi un doublon par modification directe", async () => {
    await db.exec("DELETE FROM public.transferts");
    const first = await db.query<{ numero: string }>(
      "INSERT INTO public.transferts(numero) VALUES (NULL) RETURNING numero",
    );
    const second = await db.query<{ numero: string }>(
      "INSERT INTO public.transferts(numero) VALUES (NULL) RETURNING numero",
    );
    const a = first.rows[0]?.numero;
    const b = second.rows[0]?.numero;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    await expect(
      db.exec(`UPDATE public.transferts SET numero = '${a}' WHERE numero = '${b}'`),
    ).rejects.toThrow(/duplicate key|dupliqu/i);
  });
});
