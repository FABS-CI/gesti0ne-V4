import { describe, it, expect } from "vitest";
import { computeSoldeClient } from "./etat-compte-solde";
import { statementLineLabel } from "./statement-labels";

describe("remboursement de trop-payé dans le relevé", () => {
  it("un remboursement de 58 000 ramène un solde de −58 000 à 0", () => {
    const r = computeSoldeClient({
      clientId: "c",
      factures: [{ reference: "FAC-2026-00042", date_facture: "2026-03-01", montant_total: 812000 }],
      paiements: [{ reference: "PAI-2026-00038", date_paiement: "2026-03-02", montant: 870000, statut: "valide" }],
      avoirs: [],
      remboursements: [{ reference: "RMB-2026-00001", date_remboursement: "2026-11-18", montant: 58000, statut: "valide" }],
    });
    expect(r.solde).toBe(0);
    expect(r.lignes.at(-1)).toMatchObject({ type: "Remboursement", debit: 58000, soldeProgressif: 0 });
    expect(r.totalPaiement).toBe(870000);
  });
  it("un remboursement annulé ne compte pas", () => {
    const r = computeSoldeClient({
      clientId: "c", factures: [], paiements: [], avoirs: [],
      remboursements: [{ date_remboursement: "2026-11-18", montant: 29700, statut: "annule" }],
    });
    expect(r.solde).toBe(0);
  });
  it("libellé Remboursement", () => {
    expect(statementLineLabel("Remboursement")).toBe("Remboursement");
  });
});
