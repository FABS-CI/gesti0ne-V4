// @vitest-environment node
// Script de remise à zéro avant la mise en production (scripts/production/…).
// 1. Contrôles sur le schéma réel (types Supabase générés depuis la base) : chaque table vidée
//    existe, et aucune table GARDÉE ne pointe vers une table vidée.
// 2. Exécution sur une copie PGlite : mouvements vidés, référentiel gardé, compteurs à 00001,
//    stock et soldes à zéro, protections des factures toujours actives, arrêt total si une
//    facture FNE est certifiée ou si une table gardée dépend d'une table vidée.

import { readFileSync } from "node:fs";

import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";

import { fonctionMigration } from "@/test/pg-migrations";

const SCRIPT = readFileSync("scripts/production/remise-a-zero-production.sql", "utf8");
const VIDER = [...SCRIPT.slice(SCRIPT.indexOf("ARRAY["), SCRIPT.indexOf("];")).matchAll(/'(\w+)'/g)].map(
  (m) => m[1],
);

// Schéma réel : tables et liens (Relationships) des types générés.
const TYPES = readFileSync("src/integrations/supabase/types.ts", "utf8").replace(/\r\n/g, "\n");
const BLOC_TABLES = TYPES.slice(TYPES.indexOf("    Tables: {"), TYPES.indexOf("    Views: {"));
const SCHEMA = new Map<string, string[]>(
  BLOC_TABLES.split(/\n {6}(?=[a-z0-9_]+: \{\n {8}Row: \{)/)
    .slice(1)
    .map((bloc) => {
      const nom = /^([a-z0-9_]+):/.exec(bloc)![1];
      const liens = bloc.slice(bloc.indexOf("Relationships:"));
      return [nom, [...liens.matchAll(/referencedRelation: "(\w+)"/g)].map((m) => m[1])];
    }),
);

describe("remise à zéro : liste des tables face au schéma réel", () => {
  it("le script n'est pas une migration (jamais rejoué automatiquement)", () => {
    expect(SCRIPT).toMatch(/^BEGIN;$/m);
    expect(SCRIPT).toMatch(/^COMMIT;$/m);
    // Sans CASCADE : une table gardée liée à une table vidée doit faire échouer le script.
    expect(SCRIPT.replace(/--.*$/gm, "")).not.toMatch(/\bCASCADE\b/i);
  });

  it("chaque table à vider existe dans la base", () => {
    expect(VIDER.length).toBeGreaterThan(50);
    expect(VIDER.filter((t) => !SCHEMA.has(t))).toEqual([]);
  });

  it("aucune table gardée ne pointe vers une table vidée", () => {
    const vides = new Set(VIDER);
    const liens: string[] = [];
    for (const [table, cibles] of SCHEMA)
      if (!vides.has(table)) for (const c of cibles) if (vides.has(c)) liens.push(`${table} -> ${c}`);
    expect(liens).toEqual([]);
  });

  it("le référentiel et la paie ne sont pas vidés", () => {
    for (const t of [
      "clients", "produits", "fournisseurs", "employes", "depots", "stocks_depots", "plan_comptable",
      "journaux_comptables", "exercices_comptables", "parametres_entreprise", "fne_settings",
      "profiles", "user_roles", "client_code_counters", "audit_logs", "bulletins_paie", "contrats",
    ])
      expect(VIDER).not.toContain(t);
  });
});

// ---- Copie PGlite : sous-ensemble représentatif du schéma réel -------------------------
const SCHEMA_ESSAI = `
  CREATE TABLE public.clients (client_id serial PRIMARY KEY, nom text, solde numeric NOT NULL DEFAULT 0,
    solde_points integer NOT NULL DEFAULT 0);
  CREATE TABLE public.produits (produit_id serial PRIMARY KEY, titre text, stock integer NOT NULL DEFAULT 0);
  CREATE TABLE public.stocks_depots (id serial PRIMARY KEY, produit_id int REFERENCES public.produits,
    quantite integer NOT NULL DEFAULT 0);
  CREATE TABLE public.employes (employe_id serial PRIMARY KEY, nom_complet text);
  CREATE TABLE public.contrats (contrat_id serial PRIMARY KEY, employe_id int REFERENCES public.employes);
  CREATE TABLE public.client_code_counters (prefix text PRIMARY KEY, last_num integer NOT NULL DEFAULT 0);
  CREATE TABLE public.numerotation_compteurs (type_doc text NOT NULL, annee int NOT NULL,
    dernier_numero int NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (type_doc, annee));
  CREATE TABLE public.commandes (commande_id serial PRIMARY KEY, reference text,
    client_id int REFERENCES public.clients);
  CREATE TABLE public.factures (facture_id serial PRIMARY KEY, reference text,
    commande_id int REFERENCES public.commandes, client_id int REFERENCES public.clients);
  CREATE TABLE public.paiements (paiement_id serial PRIMARY KEY, reference text, montant numeric);
  CREATE TABLE public.payment_allocations (allocation_id serial PRIMARY KEY,
    paiement_id int REFERENCES public.paiements, facture_id int REFERENCES public.factures);
  CREATE TABLE public.stock_mouvements (mouvement_id serial PRIMARY KEY,
    produit_id int REFERENCES public.produits, quantite int);
  CREATE TABLE public.fne_factures (id serial PRIMARY KEY, facture_id int REFERENCES public.factures,
    statut text, validated_at timestamptz);
  CREATE TABLE public.audit_logs (id serial PRIMARY KEY, action text);

  -- Protection réelle : une facture ne se supprime pas depuis l'application.
  CREATE FUNCTION public._facture_non_supprimable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'facture non supprimable'; END $$;
  CREATE TRIGGER trg_facture_non_supprimable BEFORE DELETE ON public.factures
    FOR EACH ROW EXECUTE FUNCTION public._facture_non_supprimable();
  -- Synchronisation réelle du stock total du produit depuis les dépôts.
  CREATE FUNCTION public._sync_stock() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN UPDATE public.produits SET stock = (SELECT coalesce(sum(quantite), 0)
      FROM public.stocks_depots WHERE produit_id = NEW.produit_id) WHERE produit_id = NEW.produit_id;
      RETURN NEW; END $$;
  CREATE TRIGGER trg_sync_stock AFTER INSERT OR UPDATE ON public.stocks_depots
    FOR EACH ROW EXECUTE FUNCTION public._sync_stock();
`;

const DONNEES = `
  INSERT INTO public.clients (nom, solde, solde_points) VALUES ('École A', 150000, 12), ('Librairie B', 0, 0);
  INSERT INTO public.produits (titre) VALUES ('Maths CM2'), ('Français 6e');
  INSERT INTO public.stocks_depots (produit_id, quantite) VALUES (1, 500), (2, 80);
  INSERT INTO public.employes (nom_complet) VALUES ('Agent 1');
  INSERT INTO public.contrats (employe_id) VALUES (1);
  INSERT INTO public.client_code_counters VALUES ('LIB', 37);
  INSERT INTO public.commandes (reference, client_id) VALUES ('CMD-2026-00055', 1);
  INSERT INTO public.factures (reference, commande_id, client_id) VALUES ('FAC-2026-00114', 1, 1);
  INSERT INTO public.paiements (reference, montant) VALUES ('PAI-2026-00154', 100000);
  INSERT INTO public.payment_allocations (paiement_id, facture_id) VALUES (1, 1);
  INSERT INTO public.stock_mouvements (produit_id, quantite) VALUES (1, -20);
  INSERT INTO public.fne_factures (facture_id, statut, validated_at) VALUES (1, 'sandbox', now());
  INSERT INTO public.numerotation_compteurs (type_doc, annee, dernier_numero) VALUES
    ('FAC', extract(year from now())::int, 114), ('CMD', extract(year from now())::int, 55),
    ('PAI', extract(year from now())::int, 154);
  INSERT INTO public.audit_logs (action) VALUES ('connexion');
`;

let db: PGlite;
const nombre = async (sql: string) => Number((await db.query<{ n: string }>(sql)).rows[0].n);
const compte = (t: string) => nombre(`SELECT count(*) AS n FROM public.${t}`);

async function lancer(): Promise<string | null> {
  try {
    await db.exec(SCRIPT);
    return null;
  } catch (e) {
    await db.exec("ROLLBACK").catch(() => undefined);
    return (e as Error).message;
  }
}

beforeEach(async () => {
  db = new PGlite();
  await db.exec(SCHEMA_ESSAI);
  await db.exec(fonctionMigration("_next_ref("));
  await db.exec(DONNEES);
});

describe("remise à zéro : exécution sur une copie", () => {
  it("vide les mouvements et garde le référentiel", async () => {
    expect(await lancer()).toBeNull();
    for (const t of ["commandes", "factures", "paiements", "payment_allocations", "stock_mouvements", "fne_factures"])
      expect(await compte(t)).toBe(0);
    expect(await compte("clients")).toBe(2);
    expect(await compte("produits")).toBe(2);
    expect(await compte("stocks_depots")).toBe(2);
    expect(await compte("employes")).toBe(1);
    expect(await compte("contrats")).toBe(1);
    expect(await compte("audit_logs")).toBe(1);
    expect(await nombre("SELECT last_num AS n FROM public.client_code_counters WHERE prefix = 'LIB'")).toBe(37);
  });

  it("les numéros de documents repartent à 00001", async () => {
    expect(await lancer()).toBeNull();
    const an = new Date().getFullYear();
    const ref = async (p: string, t: string) =>
      (await db.query<{ r: string }>(`SELECT public._next_ref('${p}', 'public.${t}', 'reference') AS r`)).rows[0].r;
    expect(await ref("FAC", "factures")).toBe(`FAC-${an}-00001`);
    expect(await ref("CMD", "commandes")).toBe(`CMD-${an}-00001`);
    expect(await ref("PAI", "paiements")).toBe(`PAI-${an}-00001`);
  });

  it("stock et soldes clients à zéro", async () => {
    expect(await lancer()).toBeNull();
    expect(await nombre("SELECT coalesce(sum(quantite), 0) AS n FROM public.stocks_depots")).toBe(0);
    expect(await nombre("SELECT coalesce(sum(stock), 0) AS n FROM public.produits")).toBe(0);
    expect(await nombre("SELECT coalesce(sum(abs(solde)) + sum(solde_points), 0) AS n FROM public.clients")).toBe(0);
  });

  it("la protection des factures reste active pour l'application", async () => {
    expect(await lancer()).toBeNull();
    await db.exec("INSERT INTO public.factures (reference) VALUES ('FAC-NOUVELLE')");
    await expect(db.exec("DELETE FROM public.factures")).rejects.toThrow(/non supprimable/);
  });

  it("arrêt total si une facture FNE est réellement certifiée", async () => {
    await db.exec("INSERT INTO public.fne_factures (facture_id, statut, validated_at) VALUES (1, 'certifiee', now())");
    expect(await lancer()).toMatch(/certifiée/);
    expect(await compte("factures")).toBe(1);
    expect(await nombre("SELECT sum(quantite) AS n FROM public.stocks_depots")).toBe(580);
  });

  it("arrêt total si une table gardée dépend d'une table vidée", async () => {
    await db.exec(`CREATE TABLE public.relances (id serial PRIMARY KEY, facture_id int REFERENCES public.factures);
      INSERT INTO public.relances (facture_id) VALUES (1);`);
    expect(await lancer()).toMatch(/truncate|référence|reference/i);
    expect(await compte("factures")).toBe(1);
    expect(await compte("paiements")).toBe(1);
    expect(await nombre("SELECT sum(abs(solde)) AS n FROM public.clients")).toBe(150000);
  });
});
