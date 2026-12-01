import { describe, expect, it } from "vitest";
import { resteFacture } from "./facture-reste";
describe("resteFacture", () => {
  it("déduit les retours validés : 3 068 500 − 0 − 61 500 = 3 007 000", () => {
    expect(resteFacture({ montant_total: 3068500, montant_paye: 0, montant_retours: 61500 })).toBe(3007000);
  });
  it("ne descend jamais sous zéro", () => {
    expect(resteFacture({ montant_total: 1000, montant_paye: 900, montant_retours: 500 })).toBe(0);
  });
});
