import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFPage } from "pdf-lib";
import { generateUnifiedAchatPDF } from "./unified-generator";
import type { DocBase } from "./fabsTemplates";

/** Capture tout le texte écrit dans le PDF, page par page, sans lire le binaire. */
function espionnerTextes() {
  const textes: string[] = [];
  const original = PDFPage.prototype.drawText;
  // On enregistre le texte puis on dessine pour de bon : l'encodage de la police est vérifié.
  const spy = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (
    this: PDFPage,
    t: string,
    o?: Parameters<PDFPage["drawText"]>[1],
  ) {
    textes.push(String(t));
    return original.call(this, t, o);
  });
  return { textes, spy };
}

const base: DocBase = {
  id: "br-1",
  br_id: "br-1",
  reference: "APP-26-6",
  date: "2026-12-10",
  clientNom: "ÉDITIONS SUPERNOVA",
  villeClient: "Abidjan",
  representant: "CAMARA MOHAMED LAMINE",
  clientTel: "057 457 9999",
  lignes: [
    {
      codeArticle: "FABS-CI30",
      reference: "Je me Prépare à l'Épreuve d'Oral d'Anglais (BEPC/BAC)",
      qte: 5005,
      // Données financières présentes dans l'objet : elles ne doivent jamais être affichées.
      prixUnitaire: 3000,
      montant: 4146592,
    },
  ],
  totalVente: 4146592,
  montantHT: 4146592,
  totalTTC: 4146592,
} as DocBase;

const heure = { heure: "09:46" };

afterEach(() => vi.restoreAllMocks());

describe("PDF du bon de réception", () => {
  it("n'affiche aucun élément financier", async () => {
    const { textes } = espionnerTextes();
    await generateUnifiedAchatPDF({ ...base, ...heure } as DocBase);
    const tout = textes.join("\n");
    for (const interdit of ["FCFA", "SOUS-TOTAL", "TOTAL À PAYER", "TOTAL A PAYER", "ARRÊTÉ", "P.U.", "MONTANT", "4 146 592", "4146592"]) {
      expect(tout.toUpperCase().includes(interdit.toUpperCase()), `contient « ${interdit} »`).toBe(false);
    }
  });

  it("affiche les informations de réception du document réel APP-26-6", async () => {
    const { textes } = espionnerTextes();
    await generateUnifiedAchatPDF({ ...base, ...heure } as DocBase);
    for (const attendu of [
      "BON DE RÉCEPTION",
      "N° APP-26-6",
      "10/12/2026",
      "09:46",
      "FOURNISSEUR",
      "ÉDITIONS SUPERNOVA",
      "Abidjan",
      "CAMARA MOHAMED LAMINE",
      "057 457 9999",
      "FABS-CI30",
      "5 005",
      "RÉCAPITULATIF DE RÉCEPTION",
      "OBSERVATIONS / RÉSERVES",
      "FOURNISSEUR / LIVREUR",
      "RÉCEPTIONNAIRE",
      "LA COMPTABILITÉ",
      "Page 1 / 1",
    ]) {
      expect(textes.some((t) => t.includes(attendu)), `manque « ${attendu} »`).toBe(true);
    }
    // Colonnes logistiques (étiquettes sur deux lignes) et absence de P.U. / MONTANT.
    for (const col of ["CODE", "DÉSIGNATION", "COMMANDÉE", "REÇUE", "REFUSÉE"]) {
      expect(textes).toContain(col);
    }
  });

  it("ne fabrique pas de quantité commandée ni refusée absente", async () => {
    const { textes } = espionnerTextes();
    await generateUnifiedAchatPDF({ ...base, ...heure } as DocBase);
    // Une seule valeur chiffrée par ligne (la reçue) ; totaux commandé/refusé en « — ».
    expect(textes.filter((t) => t === "5 005")).toHaveLength(2); // ligne + total réceptionné
    expect(textes.filter((t) => t === "—")).toHaveLength(2);
  });

  it("plusieurs pages : en-tête une fois, pied de page une fois, pagination juste", async () => {
    const { textes } = espionnerTextes();
    const lignes = Array.from({ length: 70 }, (_, i) => ({
      codeArticle: `FABS-CI${i}`,
      reference: `Article numéro ${i} avec une désignation assez longue pour passer à la ligne dans la colonne`,
      qte: 10 + i,
    }));
    await generateUnifiedAchatPDF({ ...base, ...heure, lignes } as DocBase);
    expect(textes.filter((t) => t === "BON DE RÉCEPTION")).toHaveLength(1);
    expect(textes.filter((t) => t.startsWith("RCCM"))).toHaveLength(1);
    const pages = textes.filter((t) => /^Page \d+ \/ \d+$/.test(t));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toBe(`Page 1 / ${pages.length}`);
    // Le tableau repart avec son en-tête sur chaque page qui contient des articles.
    const entetes = textes.filter((t) => t === "DÉSIGNATION").length;
    expect(entetes).toBeGreaterThan(1);
    expect(entetes).toBeLessThanOrEqual(pages.length);
    // Chaque article est écrit une fois.
    expect(textes.filter((t) => t === "FABS-CI69")).toHaveLength(1);
  });

  it("reprend les observations saisies", async () => {
    const { textes } = espionnerTextes();
    await generateUnifiedAchatPDF({ ...base, ...heure, notes: "2 cartons mouillés" } as DocBase);
    expect(textes.some((t) => t.includes("2 cartons mouillés"))).toBe(true);
  });
});
