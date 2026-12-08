import { describe, expect, it } from "vitest";
import { commandeStockDisponible } from "@/lib/commande-stock-disponible";

const lignes = [{ produit_id: "FABS-CI64", quantite: 103 }];

describe("stock disponible en modification de commande", () => {
  it("CMD-2026-00114 garde ses 103 exemplaires de FABS-CI64 malgré le stock restant de 0", () => {
    const disponible = commandeStockDisponible(0, "FABS-CI64", "validee", lignes);
    expect(disponible).toBe(103);
    expect(103 > Number(disponible)).toBe(false);
    expect(104 > Number(disponible)).toBe(true);
    expect(102 > Number(disponible)).toBe(false);
  });
  it("ne permet une hausse que dans la limite du stock restant", () => {
    expect(commandeStockDisponible(7, "FABS-CI64", "validee", lignes)).toBe(110);
  });
  it.each([undefined, "brouillon", "soumise", "en_attente", "en_attente_validation", "confirmee", "annulee"])(
    "ne recrédite pas les lignes avant validation ou après annulation (%s)", (statut) => {
      expect(commandeStockDisponible(0, "FABS-CI64", statut, lignes)).toBe(0);
    },
  );
  it("ne recrédite pas un produit ajouté à la commande", () => {
    expect(commandeStockDisponible(0, "nouveau-produit", "validee", lignes)).toBe(0);
  });
  it("additionne les anciennes lignes du même produit une seule fois", () => {
    expect(commandeStockDisponible(0, "FABS-CI64", "facturee", [
      { produit_id: "FABS-CI64", quantite: 100 },
      { produit_id: "FABS-CI64", quantite: 3 },
      { produit_id: "autre", quantite: 50 },
    ])).toBe(103);
  });
  it("ne transforme pas un stock inconnu en stock disponible", () => {
    expect(commandeStockDisponible(null, "FABS-CI64", "validee", lignes)).toBeNull();
    expect(commandeStockDisponible(undefined, "FABS-CI64", "validee", lignes)).toBeUndefined();
  });
});