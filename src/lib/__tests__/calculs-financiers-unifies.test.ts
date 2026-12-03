import { describe, expect, it } from "vitest";
import { factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";
import { computeSoldeAvantRecu, type PartRecu } from "@/lib/paiements/recu-solde";

describe("factures comptées dans le solde client (même règle que solde_client_calcule)", () => {
  it("exclut les factures annulées et les avoirs", () => {
    expect(factureCompteDansSolde("annulee")).toBe(false);
    expect(factureCompteDansSolde("ANNULE")).toBe(false);
    expect(factureCompteDansSolde("avoir")).toBe(false);
  });
  it("garde les autres factures, y compris sans statut", () => {
    expect(factureCompteDansSolde("partielle")).toBe(true);
    expect(factureCompteDansSolde("payee")).toBe(true);
    expect(factureCompteDansSolde(null)).toBe(true);
  });
});

const part = (o: Partial<PartRecu> & { paiement_id: string; montant: number }): PartRecu => ({
  statut: "valide",
  date_paiement: "2026-10-01",
  created_at: "2026-10-01T08:00:00Z",
  ...o,
});
const ref = { paiement_id: "P3", date_paiement: "2026-10-10", created_at: "2026-10-10T10:00:00Z" };

describe("solde avant paiement d'un reçu", () => {
  it("ne compte que la part affectée à la facture d'un paiement réparti", () => {
    const r = computeSoldeAvantRecu({
      totalFacture: 1000,
      paiement: ref,
      allocations: [part({ paiement_id: "P1", montant: 300 })],
      // P1 vaut 800 au total mais seuls 300 vont sur cette facture.
      paiementsRattaches: [part({ paiement_id: "P1", montant: 800 })],
    });
    expect(r.balanceBefore).toBe(700);
  });

  it("le même jour, seul un paiement créé avant compte", () => {
    const r = computeSoldeAvantRecu({
      totalFacture: 1000,
      paiement: ref,
      allocations: [
        part({ paiement_id: "P1", montant: 100, date_paiement: "2026-10-10", created_at: "2026-10-10T09:00:00Z" }),
        part({ paiement_id: "P2", montant: 200, date_paiement: "2026-10-10", created_at: "2026-10-10T11:00:00Z" }),
        part({ paiement_id: "P3", montant: 400, date_paiement: "2026-10-10", created_at: "2026-10-10T10:00:00Z" }),
      ],
      paiementsRattaches: [],
    });
    expect(r.balanceBefore).toBe(900);
  });

  it("ignore les paiements non validés", () => {
    const r = computeSoldeAvantRecu({
      totalFacture: 1000,
      paiement: ref,
      allocations: [part({ paiement_id: "P1", montant: 500, statut: "annule" })],
      paiementsRattaches: [],
    });
    expect(r.balanceBefore).toBe(1000);
  });

  it("compte en entier un ancien paiement sans affectation (repli historique)", () => {
    const r = computeSoldeAvantRecu({
      totalFacture: 1000,
      paiement: ref,
      allocations: [],
      paiementsRattaches: [part({ paiement_id: "P0", montant: 250 })],
    });
    expect(r.balanceBefore).toBe(750);
  });
});
