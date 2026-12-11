// @vitest-environment node
// 0146 : crm_dashboard recalcule les listes de la page CRM (vides en dur depuis le 16/07/2026).
// SQL réel des migrations, base PGlite jetable, données fictives.
// Chaque test compare, quand c'est utile, avec la définition d'avant 0146.

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SOCLE_SUPABASE, UTILISATEUR, fonctionMigration, migration } from "@/test/pg-migrations";

type Dash = Record<string, unknown> & {
  ca_mensuel: { mois: string; ca: number; nb: number }[];
  top_clients: { client_nom: string; ca: number; nb: number }[];
  par_type_client: { label: string; ca: number; nb: number }[];
  par_ville: { label: string; ca: number }[];
  top_representants: { label: string; ca: number; nb_clients: number }[];
  par_niveau: { label: string; ca: number; qte: number }[];
  par_categorie: { label: string; ca: number; qte: number }[];
  top_produits: { label: string; ca: number; qte: number }[];
  flop_produits: { label: string; ca: number; qte: number }[];
};

const KPI = [
  "ca_total",
  "montant_facture",
  "montant_encaisse",
  "reste_a_encaisser",
  "taux_encaissement",
  "nb_commandes",
  "nb_clients",
];
const LISTES = [
  "ca_mensuel",
  "top_clients",
  "par_type_client",
  "par_ville",
  "top_representants",
  "par_niveau",
  "par_categorie",
  "top_produits",
  "flop_produits",
];

let db: PGlite;

const C1 = "00000000-0000-0000-0000-0000000000c1"; // école, Abidjan, rep. Koné
const C2 = "00000000-0000-0000-0000-0000000000c2"; // librairie, Bouaké, rep. Koné
const PA = "00000000-0000-0000-0000-0000000000a1"; // CP1, Manuels
const PB = "00000000-0000-0000-0000-0000000000a2"; // CE1, Cahiers
const K1 = "00000000-0000-0000-0000-00000000c001"; // C1, livrée, janvier
const K2 = "00000000-0000-0000-0000-00000000c002"; // C2, facturée, février
const K3 = "00000000-0000-0000-0000-00000000c003"; // C1, annulée : exclue
const K4 = "00000000-0000-0000-0000-00000000c004"; // C2, livrée, 2025 : hors période
const F1 = "00000000-0000-0000-0000-00000000f001";
const F2 = "00000000-0000-0000-0000-00000000f002";

async function dash(fn: string, from: string | null, to: string | null): Promise<Dash> {
  const r = await db.query<{ d: Dash }>(`SELECT public.${fn}($1::date, $2::date) AS d`, [from, to]);
  return r.rows[0].d;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SOCLE_SUPABASE);
  await db.exec(`
    CREATE FUNCTION public.assert_permission(_c text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE TABLE public.clients (client_id uuid PRIMARY KEY, nom text NOT NULL, type_client text,
      ville text, representant text);
    CREATE TABLE public.produits (produit_id uuid PRIMARY KEY, titre text NOT NULL, niveau text, categorie text);
    CREATE TABLE public.commandes (commande_id uuid PRIMARY KEY, client_id uuid, statut text NOT NULL,
      date_commande date NOT NULL);
    CREATE TABLE public.commande_lignes (ligne_id serial PRIMARY KEY, commande_id uuid NOT NULL,
      produit_id uuid, designation text NOT NULL, quantite numeric NOT NULL, total_ligne numeric NOT NULL);
    CREATE TABLE public.factures (facture_id uuid PRIMARY KEY, client_id uuid, commande_id uuid,
      statut text NOT NULL, date_facture date NOT NULL, montant_total numeric NOT NULL);
    CREATE TABLE public.paiements (paiement_id serial PRIMARY KEY, facture_id uuid, statut text NOT NULL,
      date_paiement date NOT NULL, montant numeric NOT NULL);
    CREATE TABLE public.retours (retour_id uuid PRIMARY KEY, commande_id uuid, statut text);
    CREATE TABLE public.retour_lignes (ligne_id serial PRIMARY KEY, retour_id uuid NOT NULL,
      produit_id uuid, designation text, quantite numeric, total_ligne numeric);

    INSERT INTO public.clients VALUES
      ('${C1}', 'École Les Palmiers', 'ecole', 'Abidjan', 'Koné'),
      ('${C2}', 'Librairie du Centre', 'librairie', 'Bouaké', 'Koné');
    INSERT INTO public.produits VALUES
      ('${PA}', 'Lecture CP1', 'CP1', 'Manuels'),
      ('${PB}', 'Cahier CE1', 'CE1', 'Cahiers');
    INSERT INTO public.commandes VALUES
      ('${K1}', '${C1}', 'livree',   '2026-01-10'),
      ('${K2}', '${C2}', 'facturee', '2026-02-05'),
      ('${K3}', '${C1}', 'annulee',  '2026-02-06'),
      ('${K4}', '${C2}', 'livree',   '2025-11-20');
    INSERT INTO public.commande_lignes (commande_id, produit_id, designation, quantite, total_ligne) VALUES
      ('${K1}', '${PA}', 'Lecture CP1', 100, 300000),
      ('${K1}', '${PB}', 'Cahier CE1',   10,  20000),
      ('${K2}', '${PA}', 'Lecture CP1',  50, 150000),
      ('${K3}', '${PB}', 'Cahier CE1', 999, 999999),
      ('${K4}', '${PB}', 'Cahier CE1', 500, 500000);
    INSERT INTO public.factures VALUES
      ('${F1}', '${C1}', '${K1}', 'partielle', '2026-01-12', 320000),
      ('${F2}', '${C2}', '${K2}', 'impayee',   '2026-02-06', 150000);
    INSERT INTO public.paiements (facture_id, statut, date_paiement, montant) VALUES
      ('${F1}', 'valide',     '2026-01-20', 200000),
      ('${F1}', 'valide',     '2026-02-15',  50000),
      ('${F2}', 'valide',     '2026-02-20', 100000),
      ('${F2}', 'en_attente', '2026-02-21',  50000),
      (NULL,    'valide',     '2026-03-01',  10000);
    -- Retour validé de 20 Lecture CP1 sur K1, retour refusé (ignoré) sur K2.
    INSERT INTO public.retours VALUES
      ('00000000-0000-0000-0000-00000000e001', '${K1}', 'valide'),
      ('00000000-0000-0000-0000-00000000e002', '${K2}', 'refuse');
    INSERT INTO public.retour_lignes (retour_id, produit_id, designation, quantite, total_ligne) VALUES
      ('00000000-0000-0000-0000-00000000e001', '${PA}', 'Lecture CP1', 20, 60000),
      ('00000000-0000-0000-0000-00000000e002', '${PA}', 'Lecture CP1', 50, 150000);
  `);
  // Définition d'avant 0146, renommée pour la comparer à la nouvelle.
  await db.exec(
    fonctionMigration("crm_dashboard(", "0146_crm_dashboard_listes").replace(
      "FUNCTION public.crm_dashboard(",
      "FUNCTION public.crm_dashboard_avant(",
    ),
  );
  await db.exec(migration("0146_crm_dashboard_listes.sql"));
  await db.exec(UTILISATEUR);
});

afterAll(async () => {
  await db?.close();
});

describe("0146 — crm_dashboard", () => {
  it("avant 0146 : toutes les listes étaient vides malgré des ventes", async () => {
    const d = await dash("crm_dashboard_avant", "2026-01-01", "2026-12-31");
    for (const l of LISTES) expect(d[l], l).toEqual([]);
    expect(Number(d.ca_total)).toBeGreaterThan(0);
  });

  it("les indicateurs du haut sont identiques à avant", async () => {
    for (const [from, to] of [
      ["2026-01-01", "2026-12-31"],
      ["2026-02-01", "2026-02-28"],
      [null, null],
    ]) {
      const avant = await dash("crm_dashboard_avant", from, to);
      const apres = await dash("crm_dashboard", from, to);
      for (const k of KPI) expect(Number(apres[k]), `${k} ${from}`).toBe(Number(avant[k]));
    }
  });

  it("CA mensuel = paiements validés par mois, paiement sans facture compris", async () => {
    const d = await dash("crm_dashboard", "2026-01-01", "2026-12-31");
    expect(d.ca_mensuel.map((m) => [m.mois, Number(m.ca), Number(m.nb)])).toEqual([
      ["2026-01", 200000, 1],
      ["2026-02", 150000, 2],
      ["2026-03", 10000, 1],
    ]);
  });

  it("classements clients, villes, types et représentants en paiements validés", async () => {
    const d = await dash("crm_dashboard", "2026-01-01", "2026-12-31");
    expect(d.top_clients.map((c) => [c.client_nom, Number(c.ca), Number(c.nb)])).toEqual([
      ["École Les Palmiers", 250000, 1], // K3 annulée non comptée
      ["Librairie du Centre", 100000, 1], // K4 hors période non comptée
    ]);
    expect(d.par_ville.map((v) => [v.label, Number(v.ca)])).toEqual([
      ["Abidjan", 250000],
      ["Bouaké", 100000],
    ]);
    expect(d.par_type_client.map((t) => [t.label, Number(t.ca), Number(t.nb)])).toEqual([
      ["ecole", 250000, 1],
      ["librairie", 100000, 1],
    ]);
    expect(d.top_representants.map((r) => [r.label, Number(r.ca), Number(r.nb_clients)])).toEqual([
      ["Koné", 350000, 2],
    ]);
  });

  it("produits : commandes vendues de la période, nettes des retours validés", async () => {
    const d = await dash("crm_dashboard", "2026-01-01", "2026-12-31");
    // Lecture CP1 : 100 + 50 − 20 (retour validé) ; le retour refusé est ignoré.
    expect(d.top_produits.map((p) => [p.label, Number(p.qte), Number(p.ca)])).toEqual([
      ["Lecture CP1", 130, 390000],
      ["Cahier CE1", 10, 20000], // K3 annulée et K4 hors période exclues
    ]);
    expect(d.flop_produits.map((p) => p.label)).toEqual(["Cahier CE1", "Lecture CP1"]);
    expect(d.par_niveau.map((n) => [n.label, Number(n.qte)])).toEqual([
      ["CP1", 130],
      ["CE1", 10],
    ]);
    expect(d.par_categorie.map((c) => c.label)).toEqual(["Manuels", "Cahiers"]);
  });

  it("la période filtre les listes", async () => {
    const d = await dash("crm_dashboard", "2026-02-01", "2026-02-28");
    expect(d.ca_mensuel.map((m) => m.mois)).toEqual(["2026-02"]);
    expect(d.top_produits.map((p) => [p.label, Number(p.qte)])).toEqual([["Lecture CP1", 50]]);
  });

  it("anon ne peut pas exécuter la fonction ; authenticated si", async () => {
    const r = await db.query<{ anon: boolean; auth: boolean }>(`
      SELECT has_function_privilege('anon', 'public.crm_dashboard(date,date)', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.crm_dashboard(date,date)', 'EXECUTE') AS auth`);
    expect(r.rows[0]).toEqual({ anon: false, auth: true });
  });
});
