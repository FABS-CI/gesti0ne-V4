import { describe, expect, it } from "vitest";
import { afficherIconePaiement, computeSoldeFactureCommande } from "@/lib/factures/solde-commande";

const icone = (totalFacture: number, montantPaye: number, montantAvoirs = 0, detteDisponible?: number | null) =>
  afficherIconePaiement(computeSoldeFactureCommande({ totalFacture, montantPaye, montantAvoirs, detteDisponible }));

describe("icône de paiement ($) de la liste des commandes", () => {
  it("facture payée intégralement : icône absente", () => {
    expect(icone(100_000, 100_000)).toBe(false);
  });

  it("facture payée partiellement : icône présente, reste exact", () => {
    const s = computeSoldeFactureCommande({ totalFacture: 100_000, montantPaye: 40_000 });
    expect(afficherIconePaiement(s)).toBe(true);
    expect(s.resteAPayer).toBe(60_000);
  });

  it("facture non payée : icône présente", () => {
    expect(icone(100_000, 0)).toBe(true);
  });

  it("paiement qui solde exactement la facture : icône retirée", () => {
    expect(icone(100_000, 60_000)).toBe(true);
    expect(icone(100_000, 60_000 + 40_000)).toBe(false);
  });

  it("annulation d'un paiement : l'icône revient si un solde reste dû", () => {
    // Le paiement annulé n'est plus « validé » : il n'entre plus dans le payé.
    expect(icone(100_000, 100_000)).toBe(false);
    expect(icone(100_000, 100_000 - 40_000)).toBe(true);
  });

  it("facture soldée par imputation d'un avoir / retour validé : icône absente", () => {
    expect(icone(100_000, 70_000, 30_000)).toBe(false);
    expect(icone(100_000, 0, 100_000)).toBe(false);
  });

  it("trop-perçu : facture considérée comme soldée", () => {
    const s = computeSoldeFactureCommande({ totalFacture: 100_000, montantPaye: 120_000 });
    expect(s.soldee).toBe(true);
    expect(s.resteFacture).toBe(0);
    expect(afficherIconePaiement(s)).toBe(false);
  });

  it("le montant proposé ne dépasse jamais la dette réelle du client", () => {
    const s = computeSoldeFactureCommande({ totalFacture: 100_000, montantPaye: 0, detteDisponible: 25_000 });
    expect(s.resteFacture).toBe(100_000);
    expect(s.resteAPayer).toBe(25_000);
    expect(afficherIconePaiement(s)).toBe(true);
  });

  it("client déjà couvert ailleurs (dette nulle) : pas d'icône, pas de formulaire inutile", () => {
    const s = computeSoldeFactureCommande({ totalFacture: 100_000, montantPaye: 0, detteDisponible: 0 });
    expect(s.soldee).toBe(false);
    expect(s.bloqueParCredit).toBe(true);
    expect(afficherIconePaiement(s)).toBe(false);
  });

  it("arrondis : un reliquat de moins d'un demi-centime compte comme soldé", () => {
    expect(icone(100_000.004, 100_000)).toBe(false);
  });

  it("pas de facture ou solde inconnu : pas d'icône", () => {
    expect(afficherIconePaiement(null)).toBe(false);
    expect(afficherIconePaiement(undefined)).toBe(false);
  });
});
