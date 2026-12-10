import { describe, expect, it } from "vitest";
import {
  etatReception,
  formatQte,
  heureReception,
  totauxReception,
  type BonReceptionLigne,
} from "./bon-reception-model";

const l = (p: Partial<BonReceptionLigne> = {}): BonReceptionLigne => ({
  designation: "Article",
  qteRecue: 10,
  ...p,
});

describe("bon de réception : totaux", () => {
  it("ne fabrique ni quantité commandée ni quantité refusée absentes", () => {
    const t = totauxReception([l({ qteRecue: 5005 })]);
    expect(t).toEqual({ references: 1, commandee: null, recue: 5005, refusee: null });
  });
  it("additionne seulement les valeurs connues", () => {
    const t = totauxReception([
      l({ qteCommandee: 10, qteRecue: 8, qteRefusee: 2 }),
      l({ qteCommandee: 5, qteRecue: 5 }),
    ]);
    expect(t).toEqual({ references: 2, commandee: 15, recue: 13, refusee: 2 });
  });
});

describe("bon de réception : état", () => {
  it("indéterminé quand le système ne donne pas les quantités commandées", () => {
    expect(etatReception([l()])).toBeNull();
    expect(etatReception([])).toBeNull();
  });
  it("complète quand tout ce qui est commandé est reçu", () => {
    expect(etatReception([l({ qteCommandee: 10, qteRecue: 10 })])).toBe("complete");
  });
  it("partielle quand une ligne reçoit moins que commandé", () => {
    expect(
      etatReception([l({ qteCommandee: 10, qteRecue: 10 }), l({ qteCommandee: 6, qteRecue: 4 })]),
    ).toBe("partielle");
  });
  it("avec réserves dès qu'une quantité est refusée", () => {
    expect(etatReception([l({ qteRefusee: 1 })])).toBe("reserves");
    expect(etatReception([l({ qteCommandee: 10, qteRecue: 8, qteRefusee: 2 })])).toBe("reserves");
  });
  it("une quantité refusée à 0 ne crée pas de réserve", () => {
    expect(etatReception([l({ qteCommandee: 10, qteRecue: 10, qteRefusee: 0 })])).toBe("complete");
  });
});

describe("bon de réception : formats", () => {
  it("quantité avec séparateur des milliers en espace ordinaire", () => {
    expect(formatQte(5005)).toBe("5 005");
    expect(formatQte(1234567)).toBe("1 234 567");
    expect(formatQte(0)).toBe("0");
  });
  it("quantité absente : cellule vide, pas de 0 fictif", () => {
    expect(formatQte(undefined)).toBe("");
    expect(formatQte(null)).toBe("");
  });
  it("heure d'Abidjan depuis l'horodatage d'enregistrement", () => {
    expect(heureReception("2026-12-10T09:46:00Z")).toBe("09:46");
    expect(heureReception(undefined)).toBe("");
    expect(heureReception("pas une date")).toBe("");
  });
});
