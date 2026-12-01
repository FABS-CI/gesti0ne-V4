import { describe, expect, it } from "vitest";
import { joursTravaillesAffiches } from "./jours-travailles";

describe("jours travaillés — nouveau bulletin", () => {
  it("conserve exactement 22 jours saisis même si l'ancien calcul vaut 30", () => {
    expect(joursTravaillesAffiches({ jours_travailles: 22 }, { jours: 30 })).toBe(22);
  });

  it("utilise les jours du calcul serveur tant qu'aucune saisie manuelle n'existe", () => {
    expect(joursTravaillesAffiches({}, { jours: 30 })).toBe(30);
    expect(joursTravaillesAffiches({}, undefined)).toBe(0);
  });

  it("conserve une saisie manuelle à zéro", () => {
    expect(joursTravaillesAffiches({ jours_travailles: 0 }, { jours: 30 })).toBe(0);
  });
});
