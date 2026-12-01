import { describe, expect, it } from "vitest";
import { statementLineLabel } from "./statement-labels";

describe("libellés du relevé de compte", () => {
  it("une facture s'appelle seulement « Facture », sans référence", () => {
    expect(statementLineLabel("Facture")).toBe("Facture");
  });

  it("un paiement s'appelle seulement « Paiement », sans référence de facture", () => {
    expect(statementLineLabel("Paiement")).toBe("Paiement");
  });

  it("un retour validé s'appelle seulement « Retour », sans référence de facture", () => {
    expect(statementLineLabel("Avoir")).toBe("Retour");
  });

  it("une ligne inconnue ne porte aucun libellé", () => {
    expect(statementLineLabel("Solde")).toBe("");
    expect(statementLineLabel(null)).toBe("");
  });
});
