import { describe, expect, it } from "vitest";

import {
  calculerStockCommande,
  commandeAvantValidation,
  quantitesDejaSorties,
} from "@/lib/commande-stock-disponible";

// Écran de modification d'une commande : le stock lu en base est déjà diminué des
// quantités de la commande validée ; elles doivent redevenir disponibles pour elle.
const P = "prod-fabs-ci85-2";
const ligne = (quantite: number, produit_id = P, designation = "Éducation musicale Tle") => ({
  produit_id,
  designation,
  quantite,
});

describe("statut de la commande", () => {
  it("avant validation : rien n'est sorti du stock", () => {
    for (const s of ["brouillon", "soumise", "en_attente", "en_attente_validation", "confirmee"]) {
      expect(commandeAvantValidation(s)).toBe(true);
      expect(quantitesDejaSorties(s, [ligne(50)])).toEqual({});
    }
  });
  it("validée : les quantités sont déjà sorties, cumulées par produit", () => {
    expect(quantitesDejaSorties("validee", [ligne(30), ligne(20), ligne(5, "autre")])).toEqual({
      [P]: 50,
      autre: 5,
    });
  });
  it("annulée : stock déjà remis, rien à rendre disponible", () => {
    expect(quantitesDejaSorties("annulee", [ligne(50)])).toEqual({});
  });
});

describe("modification d'une commande validée (50 déjà sortis, 0 restant au dépôt)", () => {
  const sorti = { [P]: 50 };

  it("TEST 1 / 5 : quantité inchangée acceptée même si le dépôt est à 0", () => {
    const r = calculerStockCommande([ligne(50)], [0], sorti);
    expect(r.overshootIndexes).toEqual([]);
    expect(r.disponibleParLigne).toEqual([50]);
  });

  it("TEST 2 : hausse 50 → 65 acceptée si les 15 de plus sont en stock", () => {
    expect(calculerStockCommande([ligne(65)], [15], sorti).overshootIndexes).toEqual([]);
  });

  it("TEST 3 : baisse 50 → 35 acceptée", () => {
    expect(calculerStockCommande([ligne(35)], [0], sorti).overshootIndexes).toEqual([]);
  });

  it("TEST 6 : hausse au-delà du stock refusée avec produit et quantité manquante", () => {
    const r = calculerStockCommande([ligne(65)], [10], sorti);
    expect(r.overshootIndexes).toEqual([0]);
    expect(r.depassements).toEqual([
      {
        produitId: P,
        designation: "Éducation musicale Tle",
        demande: 65,
        disponible: 60,
        manque: 5,
        lignes: [0],
      },
    ]);
  });

  it("TEST 4 : plusieurs produits et même produit sur deux lignes contrôlés par produit", () => {
    const r = calculerStockCommande(
      [ligne(40), ligne(15), ligne(8, "B", "Produit B"), ligne(3, "C", "Produit C")],
      [4, 4, 0, 2],
      { [P]: 50, B: 10 },
    );
    // P : 55 demandés pour 54 disponibles → les deux lignes signalées ; B ok ; C : 3 > 2.
    expect(r.overshootIndexes).toEqual([0, 1, 3]);
    expect(r.depassements.map((d) => [d.produitId, d.manque])).toEqual([
      [P, 1],
      ["C", 1],
    ]);
  });

  it("Cas E : produit remplacé — l'ancien n'est plus demandé, le nouveau est contrôlé seul", () => {
    const r = calculerStockCommande([ligne(50, "NOUVEAU", "Nouveau")], [20], sorti);
    expect(r.depassements.map((d) => d.manque)).toEqual([30]);
  });

  it("sans les quantités déjà sorties (ancien comportement) la commande était bloquée", () => {
    expect(calculerStockCommande([ligne(50)], [0]).overshootIndexes).toEqual([0]);
  });

  it("stock inconnu : aucune ligne bloquée à tort", () => {
    expect(calculerStockCommande([ligne(50)], [undefined], sorti).overshootIndexes).toEqual([]);
  });
});
