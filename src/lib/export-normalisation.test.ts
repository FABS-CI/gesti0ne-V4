import { describe, expect, it } from "vitest";
import {
  normaliserCelluleExport,
  normaliserLignesExport,
  normaliserObjetsExport,
  normaliserTexteExport,
} from "./export-normalisation";

describe("normalisation commune des exports", () => {
  it.each([
    ["2026-12-17", "17/12/2026"],
    ["2026-01-09", "09/01/2026"],
    ["FAC-2026-00118", "|FC|26|118"],
    ["PRO-2025-01013", "|PFMA|25|1013"],
    ["CMD-2026-00155", "|BC|26|155"],
    ["BL-2026-00040", "|BL|26|40"],
  ])("%s → %s", (entree, attendu) => {
    expect(normaliserTexteExport(entree)).toBe(attendu);
  });

  it("convertit un horodatage technique en date et heure", () => {
    const local = new Date(2026, 11, 17, 9, 5);
    const entree = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}T09:05:00`;
    expect(normaliserTexteExport(entree)).toBe("17/12/2026 09:05");
  });

  it("raccourcit aussi une référence intégrée à un libellé", () => {
    expect(normaliserTexteExport("Facture FAC-2026-00118 - Client")).toBe("Facture |FC|26|118 - Client");
  });

  it("ne transforme ni les codes métier ni les nombres", () => {
    expect(normaliserTexteExport("CL-ABJ-12")).toBe("CL-ABJ-12");
    expect(normaliserTexteExport("FABS-CI95")).toBe("FABS-CI95");
    expect(normaliserCelluleExport(12500)).toBe(12500);
    expect(normaliserCelluleExport(null)).toBeNull();
  });

  it("normalise les cellules enrichies des PDF", () => {
    expect(normaliserCelluleExport({ content: "FAC-2026-00051", colSpan: 1 })).toEqual({
      content: "|FC|26|51",
      colSpan: 1,
    });
  });

  it("applique la même règle aux tableaux Excel/CSV et aux objets par module", () => {
    expect(normaliserLignesExport([["2026-12-17", "FAC-2026-00118"]])).toEqual([
      ["17/12/2026", "|FC|26|118"],
    ]);
    expect(normaliserObjetsExport([{ Date: "2026-12-17", Référence: "FAC-2026-00118" }])).toEqual([
      { Date: "17/12/2026", Référence: "|FC|26|118" },
    ]);
  });
});
