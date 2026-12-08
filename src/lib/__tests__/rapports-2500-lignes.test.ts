// @vitest-environment node
// Rapports de la page Rapports — test de bout en bout : base simulée qui, comme l'API
// Supabase, ne renvoie JAMAIS plus de 1 000 lignes par lecture (même si .limit / .range
// demandent plus). Avec 2 500 factures et 2 500 commandes, les totaux doivent être exacts.

import { beforeEach, describe, expect, it, vi } from "vitest";

type Ligne = Record<string, unknown>;

const base = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock("@/integrations/supabase/client", () => {
  const PLAFOND = 1000;
  const from = (table: string) => {
    const filtres: ((l: Ligne) => boolean)[] = [];
    let debut = 0;
    let fin = Number.POSITIVE_INFINITY;
    const q = {
      select: () => q,
      order: () => q,
      eq: (c: string, v: unknown) => (filtres.push((l) => l[c] === v), q),
      in: (c: string, vs: unknown[]) => (filtres.push((l) => vs.includes(l[c])), q),
      limit: (n: number) => ((fin = debut + n - 1), q),
      range: (a: number, b: number) => ((debut = a), (fin = b), q),
      then: (ok: (r: { data: Ligne[]; error: null }) => unknown) => {
        const lignes = (base.tables[table] ?? []).filter((l) => filtres.every((f) => f(l)));
        const page = lignes.slice(debut, Math.min(fin + 1, debut + PLAFOND));
        return Promise.resolve({ data: page, error: null }).then(ok);
      },
    };
    return q;
  };
  return { supabase: { from } };
});

import { REPORTS } from "@/lib/rapports-index-defs";

const N = 2500;

beforeEach(() => {
  const factures: Ligne[] = [];
  const commandes: Ligne[] = [];
  for (let i = 0; i < N; i++) {
    factures.push({
      facture_id: `f${i}`,
      reference: `FAC-${i}`,
      date_facture: "2026-10-01",
      date_echeance: "2026-11-01",
      client_nom: `Client ${i % 50}`,
      statut: "partielle",
      montant_total: 1000,
      montant_paye: 400,
      exercice_id: "ex",
    });
    commandes.push({
      reference: `CMD-${i}`,
      date_commande: "2026-10-01",
      client_nom: "x",
      commercial_nom: "y",
      statut: "validee",
      nb_produits: 1,
      montant_total: 2000,
      exercice_id: "ex",
    });
  }
  base.tables = { factures, commandes, factures_retours_valides: [] };
});

const rapport = (table: string) => {
  const r = REPORTS.find((x) => x.table === table);
  if (!r?.fetcher || !r.summary) throw new Error(`rapport ${table} introuvable`);
  return r as Required<Pick<typeof r, "fetcher" | "summary">> & typeof r;
};
const valeur = (rows: Record<string, unknown>[], summary: (r: Record<string, unknown>[]) => { label: string; value: string }[], label: string) =>
  summary(rows).find((s) => s.label === label)?.value ?? "";
const chiffres = (s: string) => Number(s.replace(/\D/g, ""));

describe("rapports au-delà de 1 000 lignes (base plafonnée à 1 000 par lecture)", () => {
  it("Factures : 2 500 lignes, total facturé et reste à recouvrer exacts", async () => {
    const r = rapport("factures");
    const rows = await r.fetcher("ex");
    expect(rows).toHaveLength(N);
    expect(chiffres(valeur(rows, r.summary, "Total facturé"))).toBe(N * 1000);
    expect(chiffres(valeur(rows, r.summary, "Reste à recouvrer"))).toBe(N * 600);
  });

  it("Commandes : 2 500 lignes, total TTC exact", async () => {
    const r = rapport("commandes");
    const rows = await r.fetcher("ex");
    expect(rows).toHaveLength(N);
    expect(chiffres(valeur(rows, r.summary, "Total montant TTC"))).toBe(N * 2000);
  });

  it("État de compte (rapport) : solde total dû exact sur 2 500 factures", async () => {
    const r = rapport("etat_compte");
    const rows = await r.fetcher("ex");
    expect(rows).toHaveLength(50);
    expect(chiffres(valeur(rows, r.summary, "Solde total dû"))).toBe(N * 600);
  });
});
