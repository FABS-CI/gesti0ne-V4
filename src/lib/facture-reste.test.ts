import { describe, expect, it } from "vitest";
import { resteFacture, statutFactureAffiche } from "./facture-reste";
describe("resteFacture", () => {
  it("déduit les retours validés : 3 068 500 − 0 − 61 500 = 3 007 000", () => {
    expect(resteFacture({ montant_total: 3068500, montant_paye: 0, montant_retours: 61500 })).toBe(3007000);
  });
  it("ne descend jamais sous zéro", () => {
    expect(resteFacture({ montant_total: 1000, montant_paye: 900, montant_retours: 500 })).toBe(0);
  });
});
describe("statutFactureAffiche", () => {
  it("affiche « payée » quand paiements + retours couvrent la facture (FAC-2026-00106)", () => {
    expect(statutFactureAffiche({ statut: "partielle", montant_total: 2509000, montant_paye: 2470000, montant_retours: 39000 })).toBe("payee");
  });
  it("garde « partielle » quand il reste à payer (FAC-2026-00101)", () => {
    expect(statutFactureAffiche({ statut: "partielle", montant_total: 7999200, montant_paye: 7849200, montant_retours: 0 })).toBe("partielle");
  });
  it("ne change jamais une facture annulée", () => {
    expect(statutFactureAffiche({ statut: "annulee", montant_total: 1000, montant_paye: 0, montant_retours: 1000 })).toBe("annulee");
  });
});
