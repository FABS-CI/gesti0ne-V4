// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fonctionMigration } from "@/test/pg-migrations";

let db: PGlite;
const ids = {
  premier: "eeeeeeee-0000-0000-0000-000000000001",
  deuxieme: "eeeeeeee-0000-0000-0000-000000000002",
  troisieme: "eeeeeeee-0000-0000-0000-000000000003",
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT 'aaaaaaaa-0000-0000-0000-000000000001'::uuid $$;
    CREATE FUNCTION public.has_role(_user_id uuid, _role text) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE SEQUENCE public.employe_ref_seq START 3;
    CREATE TABLE public.employes (
      employe_id uuid PRIMARY KEY,
      matricule text,
      date_embauche date,
      created_at timestamptz DEFAULT now()
    );
    ALTER TABLE public.employes ADD CONSTRAINT employes_matricule_unique UNIQUE (matricule);
    ALTER TABLE public.employes ADD CONSTRAINT employes_matricule_format_chk
      CHECK (matricule ~ '^EP-[0-9]{2,}$');
    INSERT INTO public.employes (employe_id, matricule, date_embauche) VALUES
      ('${ids.deuxieme}', 'EP-02', '2024-01-01'),
      ('${ids.premier}', 'EP-03', '2023-01-01'),
      ('${ids.troisieme}', 'EP-01', '2025-01-01');
    ${fonctionMigration("renumber_employes_matricules(")}
  `);
});

afterAll(async () => {
  await db?.close();
});

describe("renumérotation des matricules EP-NN", () => {
  it("respecte le format et l'unicité à chaque étape, même si on la répète", async () => {
    for (let passage = 0; passage < 2; passage += 1) {
      const result = await db.query<{ n: number }>("SELECT public.renumber_employes_matricules() AS n");
      expect(result.rows[0].n).toBe(3);
      const rows = await db.query<{ employe_id: string; matricule: string }>(
        "SELECT employe_id, matricule FROM public.employes",
      );
      expect(Object.fromEntries(rows.rows.map((row) => [row.employe_id, row.matricule]))).toEqual({
        [ids.premier]: "EP-01",
        [ids.deuxieme]: "EP-02",
        [ids.troisieme]: "EP-03",
      });
    }
    const sequence = await db.query<{ last_value: string }>("SELECT last_value FROM public.employe_ref_seq");
    expect(Number(sequence.rows[0].last_value)).toBe(3);
  });
});
