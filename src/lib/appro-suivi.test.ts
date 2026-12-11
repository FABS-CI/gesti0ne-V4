import { describe, expect, it } from "vitest";
import type { Achat, AchatLigne, CommandeFournisseurSuivi } from "@/lib/achats-api";
import {
  correspondAuFiltre,
  etatReception,
  natureAppro,
  resteARecevoir,
  suiviAppro,
} from "./appro-suivi";

const achat = (p: Partial<Achat>): Achat =>
  ({ achat_id: "a", reference: "APP-2026-00001", statut: "recu", ...p }) as Achat;
const ligne = (p: Partial<AchatLigne>): AchatLigne => ({ quantite: 0, ...p }) as AchatLigne;

describe("suivi des approvisionnements", () => {
  it("nature : commande, réception, direct", () => {
    expect(natureAppro({ est_commande: true, commande_achat_id: null })).toBe("commande");
    expect(natureAppro({ est_commande: false, commande_achat_id: "c" })).toBe("reception");
    expect(natureAppro({})).toBe("direct");
  });

  it("état : en attente, partielle, complète ; inconnu sans commandé", () => {
    expect(etatReception(5005, 0)).toBe("en_attente");
    expect(etatReception(5005, 3000)).toBe("partielle");
    expect(etatReception(5005, 5005)).toBe("complete");
    expect(etatReception(null, 10)).toBeNull();
    expect(resteARecevoir(5005, 3000, 2005)).toBe(0);
  });

  it("commande : cumul des réceptions validées (vue de suivi)", () => {
    const c = { quantite_commandee: 5005, quantite_recue: 3000 } as CommandeFournisseurSuivi;
    expect(
      suiviAppro(achat({ est_commande: true, statut: "commande" }), [ligne({ quantite: 5005 })], c),
    ).toEqual({
      nature: "commande",
      commandee: 5005,
      recue: 3000,
      reste: 2005,
      etat: "partielle",
    });
  });

  it("2e réception de 2 005 sur 5 005 après 3 000 : COMPLÈTE, reste 0", () => {
    const s = suiviAppro(achat({ commande_achat_id: "c" }), [
      ligne({ quantite: 2005, quantite_commandee: 5005, quantite_deja_recue: 3000 }),
    ]);
    expect(s).toEqual({
      nature: "reception",
      commandee: 5005,
      recue: 2005,
      reste: 0,
      etat: "complete",
    });
  });

  it("brouillon de réception : reste et état inconnus (rien n'est encore entré)", () => {
    const s = suiviAppro(achat({ commande_achat_id: "c", statut: "brouillon" }), [
      ligne({ quantite: 3000, quantite_commandee: 5005, quantite_deja_recue: null }),
    ]);
    expect(s.etat).toBeNull();
    expect(correspondAuFiltre(s, "brouillon", "en_attente")).toBe(true);
  });

  it("direct : prévu contre reçu ; ancien approvisionnement sans prévu → « — »", () => {
    expect(
      suiviAppro(achat({}), [ligne({ quantite: 800, quantite_commandee: 1000 })]),
    ).toMatchObject({
      reste: 200,
      etat: "partielle",
    });
    const ancien = suiviAppro(achat({}), [ligne({ quantite: 800, quantite_commandee: null })]);
    expect(ancien).toMatchObject({ commandee: null, reste: null, etat: null });
    expect(correspondAuFiltre(ancien, "recu", "direct")).toBe(true);
    expect(correspondAuFiltre(ancien, "recu", "partielle")).toBe(false);
  });
});
