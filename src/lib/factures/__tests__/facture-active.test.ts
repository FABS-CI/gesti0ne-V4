import { describe, expect, it } from "vitest";

import { factureActiveDeCommande } from "@/lib/factures/facture-active";

// A9 (audit du 02/12/2026) : « Solder la facture » lisait la facture de la commande avec
// maybeSingle() ; une commande refacturée (facture annulée + nouvelle facture) renvoyait
// deux lignes et l'écran plantait.
describe("factureActiveDeCommande", () => {
  const f = (facture_id: string, statut: string | null, created_at: string) => ({
    facture_id,
    statut,
    created_at,
  });

  it("aucune facture → null", () => {
    expect(factureActiveDeCommande([])).toBeNull();
  });

  it("facture annulée + nouvelle facture → la nouvelle", () => {
    const r = factureActiveDeCommande([
      f("ancienne", "annulee", "2026-11-01T10:00:00Z"),
      f("nouvelle", "emise", "2026-11-03T10:00:00Z"),
    ]);
    expect(r?.facture_id).toBe("nouvelle");
  });

  it("ignore annule, annulee et avoir (même règle que le solde client)", () => {
    expect(
      factureActiveDeCommande([
        f("a", "annule", "2026-11-05T00:00:00Z"),
        f("b", "AVOIR", "2026-11-06T00:00:00Z"),
        f("c", "Annulee", "2026-11-07T00:00:00Z"),
      ]),
    ).toBeNull();
  });

  it("deux factures actives → la plus récente", () => {
    const r = factureActiveDeCommande([
      f("x", "payee", "2026-11-02T00:00:00Z"),
      f("y", "emise", "2026-11-04T00:00:00Z"),
      f("z", null, "2026-11-03T00:00:00Z"),
    ]);
    expect(r?.facture_id).toBe("y");
  });
});
