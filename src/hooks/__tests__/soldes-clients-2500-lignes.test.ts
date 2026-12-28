// @vitest-environment node
// A10 (audit du 02/12/2026) — test de bout en bout du calcul : base simulée qui, comme
// l'API Supabase, ne renvoie JAMAIS plus de 1 000 lignes par lecture. Avec plus de 1 000
// factures, affectations et retours, les soldes de « État de compte clients » et de
// « Clients débiteurs » doivent rester exacts pour chaque client.

import { beforeEach, describe, expect, it, vi } from "vitest";

type Ligne = Record<string, unknown>;

const base = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  lectures: [] as { table: string; lignes: number }[],
}));

vi.mock("@/integrations/supabase/client", () => {
  const PLAFOND = 1000;
  const valeur = (l: Ligne, col: string): unknown => {
    if (!col.includes(".")) return l[col];
    const [rel, champ] = col.split(".");
    const r = l[rel] as Ligne | Ligne[] | null;
    return Array.isArray(r) ? r[0]?.[champ] : r?.[champ];
  };
  const from = (table: string) => {
    const filtres: ((l: Ligne) => boolean)[] = [];
    let debut = 0;
    let fin = Number.POSITIVE_INFINITY;
    const q = {
      select: () => q,
      or: () => q,
      order: () => q,
      not: (col: string, op: string, v: unknown) => {
        if (op !== "is" || v !== null) throw new Error(`not non simulé : ${op}`);
        filtres.push((l) => valeur(l, col) != null);
        return q;
      },
      eq: (col: string, v: unknown) => (filtres.push((l) => valeur(l, col) === v), q),
      neq: (col: string, v: unknown) => (filtres.push((l) => valeur(l, col) !== v), q),
      range: (a: number, b: number) => ((debut = a), (fin = b), q),
      then: (ok: (r: { data: Ligne[]; error: null }) => unknown) => {
        const lignes = (base.tables[table] ?? []).filter((l) => filtres.every((f) => f(l)));
        // Plafond du serveur : au plus 1 000 lignes, même si la plage demandée est plus large.
        const page = lignes.slice(debut, Math.min(fin + 1, debut + PLAFOND));
        base.lectures.push({ table, lignes: page.length });
        return Promise.resolve({ data: page, error: null }).then(ok);
      },
    };
    return q;
  };
  return { supabase: { from } };
});

import { chargerClientsDebiteurs } from "@/hooks/use-clients-debiteurs";
import { chargerEtatCompteClients } from "@/hooks/use-etat-compte-clients";

const NB_CLIENTS = 500;
const FACTURES_PAR_CLIENT = 5; // 2 500 factures de 1 000
const AFFECTATIONS_PAR_CLIENT = 3; // 1 500 affectations de 500
const RETOURS_PAR_CLIENT = 3; // 1 500 retours de 100 (validés)

function remplir() {
  const clients: Ligne[] = [];
  const factures: Ligne[] = [];
  const allocations: Ligne[] = [];
  const retours: Ligne[] = [];
  for (let c = 0; c < NB_CLIENTS; c++) {
    const client_id = `c${String(c).padStart(4, "0")}`;
    clients.push({
      client_id,
      reference: `CL-${c}`,
      nom: `Client ${c}`,
      telephone: null,
      representant: null,
      ville: null,
      plafond_credit: 0,
      actif: true,
    });
    for (let i = 0; i < FACTURES_PAR_CLIENT; i++) {
      factures.push({
        facture_id: `${client_id}-f${i}`,
        client_id,
        montant_total: 1000,
        date_facture: "2026-10-01",
        statut: "emise",
      });
    }
    for (let i = 0; i < AFFECTATIONS_PAR_CLIENT; i++) {
      allocations.push({
        allocation_id: `${client_id}-a${i}`,
        montant: 500,
        facture_id: `${client_id}-f${i}`,
        factures: { client_id },
        paiements: { date_paiement: "2026-10-15", statut: "valide" },
      });
    }
    for (let i = 0; i < RETOURS_PAR_CLIENT; i++) {
      retours.push({
        retour_id: `${client_id}-r${i}`,
        client_id,
        facture_id: `${client_id}-f4`,
        montant: 100,
        date_retour: "2026-10-20",
        statut: "valide",
      });
    }
  }
  base.tables = {
    clients,
    factures,
    payment_allocations: allocations,
    retours,
    remboursements_clients: [],
    soldes_ouverture_clients: [],
    factures_retours_valides: clients.map((c) => ({
      facture_id: `${c.client_id as string}-f4`,
      montant_retours: 100 * RETOURS_PAR_CLIENT,
    })),
  };
  base.lectures = [];
}

// Solde attendu : 5 × 1 000 − 3 × 500 − 3 × 100 = 3 200 pour chaque client.
const SOLDE_ATTENDU = FACTURES_PAR_CLIENT * 1000 - AFFECTATIONS_PAR_CLIENT * 500 - RETOURS_PAR_CLIENT * 100;

describe("soldes clients au-delà de 1 000 lignes (base plafonnée à 1 000 par lecture)", () => {
  beforeEach(remplir);

  it("la base simulée est bien au-dessus du plafond", () => {
    expect(base.tables.factures).toHaveLength(2500);
    expect(base.tables.payment_allocations).toHaveLength(1500);
    expect(base.tables.retours).toHaveLength(1500);
  });

  it("État de compte clients : solde exact pour les 500 clients", async () => {
    const { rows } = await chargerEtatCompteClients("", null);
    expect(rows).toHaveLength(NB_CLIENTS);
    const faux = rows.filter((r) => Math.abs(r.solde - SOLDE_ATTENDU) > 0.01);
    expect(faux).toEqual([]);
    // Factures lues en 3 pages (1 000 + 1 000 + 500).
    expect(base.lectures.filter((l) => l.table === "factures").map((l) => l.lignes)).toEqual([
      1000, 1000, 500,
    ]);
  });

  it("Clients débiteurs : 500 débiteurs, solde exact, factures impayées comptées", async () => {
    const rows = await chargerClientsDebiteurs();
    expect(rows).toHaveLength(NB_CLIENTS);
    expect(rows.filter((r) => Math.abs(r.solde - SOLDE_ATTENDU) > 0.01)).toEqual([]);
    // f0-f2 : 1 000 − 500 ; f3 : 1 000 ; f4 : 1 000 − 300 de retours → 5 impayées.
    expect(rows.filter((r) => r.nbFacturesImpayees !== 5)).toEqual([]);
  });

  it("Clients débiteurs : seul le solde d'ouverture de l'exercice actif compte", async () => {
    base.tables.exercices = [
      { exercice_id: "e25", is_actif: false },
      { exercice_id: "e26", is_actif: true },
    ];
    base.tables.soldes_ouverture_clients = [
      { id: "1", client_id: "c0000", exercice_id: "e25", montant: 700 },
      { id: "2", client_id: "c0000", exercice_id: "e26", montant: 700 },
    ];
    const rows = await chargerClientsDebiteurs();
    expect(rows.find((r) => r.client_id === "c0000")?.solde).toBe(SOLDE_ATTENDU + 700);
  });
});
