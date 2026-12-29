import { describe, it, expect } from "vitest";
import {
  formatDocumentReference as f,
  formatDocumentReferencesInText,
  toStoredReferencePattern as back,
  shortenReference as s,
} from "./document-reference";

describe("formatDocumentReferencesInText", () => {
  it("convertit chaque référence sans modifier le reste du libellé", () => {
    expect(formatDocumentReferencesInText("Facture FAC-2026-00118 puis CMD-2026-00082")).toBe(
      "Facture |FC|26|118 puis |BC|26|82",
    );
    expect(formatDocumentReferencesInText("Produit FABS-CI95, texte libre")).toBe("Produit FABS-CI95, texte libre");
    expect(formatDocumentReferencesInText("Pièce CP-FAC-2026-00114")).toBe("Pièce |CP-FC|26|114");
  });
});

describe("formatDocumentReference", () => {
  it.each([
    ["FAC-2026-00001", "|FC|26|1"],
    ["FAC-2026-00051", "|FC|26|51"],
    ["FAC-2026-00125", "|FC|26|125"],
    ["CP-FAC-2026-00114", "|CP-FC|26|114"],
    ["FAC-2026-01000", "|FC|26|1000"],
    ["PFMA-2025-01013", "|PFMA|25|1013"],
    ["PRO-2026-00025", "|PFMA|26|25"],
    ["BC-2026-00155", "|BC|26|155"],
    ["CMD-2026-00042", "|BC|26|42"],
    ["BL-2026-00040", "|BL|26|40"],
    ["CL-2026-13-C001", "|CL|26|13-C1"],
    ["BL-2026-00103-C001-665e4a", "|BL|26|103-C1"],
    ["BL-2026-00103-C002", "|BL|26|103-C2"],
    ["TRN-20261116-4810", "|TRN|26|4810"],
    ["PAI-2026-00031", "|PAI|26|31"],
    ["PAI-2026-00135", "|PAI|26|135"],
    ["REC-2026-00015", "|REC|26|15"],
  ])("%s → %s", (a, b) => expect(f(a)).toBe(b));
  it("ne touche pas aux autres références", () => {
    expect(f("COL-00001")).toBe("COL-00001");
    expect(f("FABS-CI95")).toBe("FABS-CI95");
    expect(f(null)).toBe("");
  });
  it("recherche inverse", () => expect(back("|FC|26|51")).toBe("FAC-2026-00051"));
  it("recherche inverse d'une contre-passation", () => expect(back("|CP-FC|26|114")).toBe("CP-FAC-2026-00114"));
});

describe("shortenReference (libellé du relevé)", () => {
  it.each([
    ["FAC-2026-00056", "FAC-2026-56"],
    ["FAC-2026-00009", "FAC-2026-9"],
    ["FAC-2026-00014", "FAC-2026-14"],
    ["FAC-2026-01000", "FAC-2026-1000"],
    ["CMD-2026-00042", "CMD-2026-42"],
  ])("%s → %s", (a, b) => expect(s(a)).toBe(b));
  it("ne touche pas aux autres références", () => {
    expect(s("RET-260917-001")).toBe("RET-260917-001");
    expect(s("FABS-CI95")).toBe("FABS-CI95");
    expect(s(null)).toBe("");
  });
});

import { formatDocumentReference as fdr } from "./document-reference";
it("bon de retour RET-261112-002 → |RET|26|2", () => { expect(fdr("RET-261112-002")).toBe("|RET|26|2"); });

describe("format |TYPE|AA|N étendu à tous les documents", () => {
  it.each([
    ["APP-2026-00002", "|APP|26|2"],
    ["BUL-2026-00027", "|BUL|26|27"],
    ["INV-2026-00001", "|INV|26|1"],
    ["SPC-2026-00003", "|SPC|26|3"],
    ["INC-2026-00012", "|INC|26|12"],
    ["AV-2026-00004", "|AV|26|4"],
    ["TRN-20260719-2394", "|TRN|26|2394"],
  ])("%s → %s", (a, b) => expect(f(a)).toBe(b));
  it("codes clients et matricules inchangés", () => {
    expect(f("CL-ABJ-12")).toBe("CL-ABJ-12");
    expect(f("EP-01")).toBe("EP-01");
  });
  it("recherche inverse BUL", () => expect(back("|BUL|26|27")).toBe("BUL-2026-00027"));
});

describe("tournée séquentielle", () => {
  it("TRN-2026-00005 → |TRN|26|5", () => {
    expect(f("TRN-2026-00005")).toBe("|TRN|26|5");
  });
});
