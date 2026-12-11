import { describe, expect, it } from "vitest";
import type { Achat } from "@/lib/achats-api";
import { erreurQuantiteCommandee } from "./achats-quantite-commandee";
import { buildAchatPdfData } from "./pdf/achat-pdf-data";
import { buildBonReceptionModel } from "./pdf/bon-reception-model";

const achat = { achat_id: "a", reference: "APP-2026-00006", date_achat: "2026-12-10", montant: 0 } as unknown as Achat;
const ligne = (quantite: number, quantite_commandee?: number | null) => ({
  reference_produit: "FABS-CI30", designation: "Manuel", quantite, prix_unitaire: 0, remise_pct: 0, total_ligne: 0, quantite_commandee,
});
const etat = (...l: ReturnType<typeof ligne>[]) => buildBonReceptionModel(buildAchatPdfData(achat, l));

describe("Quantité commandée d'un approvisionnement", () => {
  it("est facultative, entière et positive", () => {
    expect(erreurQuantiteCommandee(null)).toBeNull();
    expect(erreurQuantiteCommandee(undefined)).toBeNull();
    expect(erreurQuantiteCommandee(0)).toBeNull();
    expect(erreurQuantiteCommandee(6000)).toBeNull();
    expect(erreurQuantiteCommandee(-1)).not.toBeNull();
    expect(erreurQuantiteCommandee(2.5)).not.toBeNull();
  });

  it("donne l'état du bon : COMPLÈTE si tout est reçu, PARTIELLE sinon", () => {
    expect(etat(ligne(5005, 5005)).etat).toBe("COMPLÈTE");
    expect(etat(ligne(5005, 6000)).etat).toBe("PARTIELLE");
    expect(etat(ligne(5005, 6000)).totaux).toEqual({ totalCommandee: 6000, totalRecue: 5005, totalDejaRecue: 0 });
  });

  it("non renseignée sur une ligne : aucun état ni total inventé", () => {
    expect(etat(ligne(5005)).etat).toBeNull();
    expect(etat(ligne(10, 10), ligne(5, null)).etat).toBeNull();
    expect(etat(ligne(10, 10), ligne(5, null)).totaux.totalCommandee).toBeNull();
  });
});
