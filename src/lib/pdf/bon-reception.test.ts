import { describe, expect, it } from "vitest";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import type { Achat } from "@/lib/achats-api";
import { buildAchatPdfData } from "./achat-pdf-data";
import { BonReceptionDocument } from "./bon-reception-document";
import { CommercialDocument } from "./commercial-document";
import {
  buildBonReceptionModel,
  computeEtat,
  computeTotaux,
  formatHeureReception,
  formatQuantite,
  type BonReceptionLigne,
} from "./bon-reception-model";

/** Texte réellement écrit dans le PDF, page par page (lu dans le fichier produit). */
async function textesParPage(bytes: Uint8Array): Promise<string[][]> {
  const pdf = await PDFDocument.load(bytes);
  const latin = new TextDecoder("latin1");
  const cp1252 = new TextDecoder("windows-1252");
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => pdf.context.lookup(r)) : [contents];
    const out: string[] = [];
    for (const s of streams) {
      if (!(s instanceof PDFRawStream)) continue;
      const src = latin.decode(decodePDFRawStream(s).decode());
      for (const m of src.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
        const hex = m[1] ?? "";
        const octets = new Uint8Array(hex.length / 2);
        for (let i = 0; i < octets.length; i++) octets[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        out.push(cp1252.decode(octets));
      }
    }
    return out;
  });
}

const compte = (pages: string[][], texte: string) => pages.flat().filter((t) => t === texte).length;

const achat = {
  achat_id: "a6",
  reference: "APP-2026-00006",
  date_achat: "2026-08-14",
  created_at: "2026-08-14T09:07:00+00:00",
  montant: 4146592,
  notes: null,
  reference_fournisseur: null,
  fournisseurs: { raison_sociale: "ÉDITIONS SUPERNOVA", ville: "Abidjan", telephone: "(+225) 057 457 9999" },
} as unknown as Achat;

const ligne = {
  reference_produit: "FABS-CI30",
  designation: "Manuel FABS-CI Supernova",
  quantite: 5005,
  prix_unitaire: 828.49,
  remise_pct: 0,
  total_ligne: 4146592,
};

async function genererBR(a: Achat, lignes: (typeof ligne)[]) {
  const doc = new BonReceptionDocument(buildBonReceptionModel(buildAchatPdfData(a, lignes)));
  await doc.init();
  await doc.drawContent();
  return textesParPage(await doc.getBytes());
}

const TERMES_FINANCIERS = ["FCFA", "SOUS-TOTAL", "TOTAL À PAYER", "P.U.", "MONTANT", "4 146 592", "4146592", "Arrêté", "BANQUES", "828"];

describe("Bon de réception : règles", () => {
  it("écrit les quantités avec un espace simple", () => {
    expect(formatQuantite(5005)).toBe("5 005");
    expect(formatQuantite(70)).toBe("70");
  });

  it("prend l'heure dans created_at au fuseau d'Abidjan, jamais l'heure d'impression", () => {
    expect(formatHeureReception("2026-08-14T23:30:00+02:00")).toBe("21:30");
    expect(formatHeureReception(null)).toBe("—");
  });

  it("n'invente pas de quantité commandée", () => {
    const m = buildBonReceptionModel(buildAchatPdfData(achat, [ligne]));
    expect(m.lignes[0]).toEqual({ num: 1, code: "FABS-CI30", designation: "Manuel FABS-CI Supernova", qteCommandee: null, qteRecue: 5005, qteDejaRecue: null });
    expect(m.totaux).toEqual({ totalCommandee: null, totalRecue: 5005, totalDejaRecue: 0 });
    expect(m.etat).toBeNull();
  });

  it("ne donne un état que lorsque les quantités réelles le permettent", () => {
    const l = (c: number | null, r: number, d: number | null = 0): BonReceptionLigne => ({
      num: 1, code: "A", designation: "A", qteCommandee: c, qteRecue: r, qteDejaRecue: d,
    });
    // 2e réception : 2 005 reçus après 3 000 sur 5 005 → COMPLÈTE (cumul).
    expect(computeEtat(computeTotaux([l(5005, 2005, 3000)]))).toBe("COMPLÈTE");
    expect(computeEtat(computeTotaux([l(5005, 1000, 3000)]))).toBe("PARTIELLE");
    expect(computeEtat(computeTotaux([l(5005, 5005)]))).toBe("COMPLÈTE");
    expect(computeEtat(computeTotaux([l(5005, 3000)]))).toBe("PARTIELLE");
    expect(computeEtat(computeTotaux([l(10, 10), l(null, 5)]))).toBeNull();
  });
});

describe("Bon de réception : PDF", () => {
  it("le BR APP-26-6 n'affiche aucun terme financier", async () => {
    const pages = await genererBR(achat, [ligne]);
    const tout = pages.flat().join(" | ");
    for (const terme of TERMES_FINANCIERS) expect(tout.includes(terme), `le BR contient « ${terme} »`).toBe(false);

    expect(pages).toHaveLength(1);
    expect(compte(pages, "BON DE RÉCEPTION")).toBe(1);
    expect(tout).toContain("ÉDITIONS SUPERNOVA");
    expect(tout).toContain("FABS-CI30");
    expect(tout).toContain("N° |APP|26|6");
    expect(tout).toContain("14/08/2026");
    expect(tout).toContain("09:07");
    // 5 005 : une fois dans la colonne QTÉ REÇUE, une fois dans le récapitulatif.
    expect(compte(pages, "5 005")).toBe(2);
    // Éléments retirés du modèle : plus aucune trace dans le fichier produit.
    for (const retire of [
      "REFUSÉE", "Nombre de références", "Quantité totale refusée", "AVEC RÉSERVES", "OBSERVATIONS / RÉSERVES",
      "FOURNISSEUR / LIVREUR", "RÉCEPTIONNAIRE", "LA COMPTABILITÉ",
    ]) {
      expect(compte(pages, retire), `le BR contient encore « ${retire} »`).toBe(0);
    }
    // Colonnes conservées, récapitulatif réduit, une seule zone de signature.
    for (const garde of [
      "N°", "CODE", "DÉSIGNATION", "COMMANDÉE", "REÇUE", "RÉCAPITULATIF DE RÉCEPTION", "Quantité totale commandée",
      "Quantité totale reçue", "ÉTAT DE RÉCEPTION", "LE RESPONSABLE STOCK", "Nom et prénom :", "Date :", "Signature et cachet :",
    ]) {
      expect(compte(pages, garde), `« ${garde} » attendu une fois`).toBe(1);
    }
    // Quantité commandée absente du système : aucun état inventé, aucune case.
    for (const etat of ["COMPLÈTE", "PARTIELLE"]) expect(compte(pages, etat)).toBe(0);
    expect(compte(pages, "Page 1 / 1")).toBe(1);
  });

  it("adresse et référence du document fournisseur seulement si elles existent", async () => {
    const sans = (await genererBR(achat, [ligne])).flat();
    expect(sans).not.toContain("Adresse :");
    expect(sans).not.toContain("Réf. document :");
    const avec = (
      await genererBR(
        {
          ...achat,
          reference_fournisseur: "BL-SN-778",
          notes: "Deux cartons abîmés",
          fournisseurs: { ...achat.fournisseurs, adresse: "Cocody Riviera" },
        } as unknown as Achat,
        [ligne],
      )
    ).flat();
    expect(avec).toContain("Adresse :");
    expect(avec).toContain("Cocody Riviera");
    expect(avec).toContain("BL-SN-778");
    // Les notes restent dans l'ERP : la zone d'observations n'existe plus sur le bon.
    expect(avec).not.toContain("Deux cartons abîmés");
  });

  it("70 lignes : plusieurs pages, en-tête et pied une seule fois, tableau rappelé", async () => {
    const lignes = Array.from({ length: 70 }, (_, i) => ({
      ...ligne,
      reference_produit: `FABS-CI${i + 1}`,
      designation:
        i % 5 === 0
          ? `Manuel de mathématiques FABS-CI collection Supernova niveau ${i + 1} édition revue et augmentée`
          : `Manuel ${i + 1}`,
      quantite: 100 + i,
    }));
    const pages = await genererBR(achat, lignes);
    expect(pages.length).toBeGreaterThan(1);

    // En-tête : première page seulement.
    expect(compte(pages, "BON DE RÉCEPTION")).toBe(1);
    expect(pages[0]).toContain("BON DE RÉCEPTION");
    expect(compte(pages, "Heure de réception :")).toBe(1);
    // Pied : dernière page seulement.
    expect(compte(pages, "ÉDITIONS FABS-CI")).toBe(1);
    expect(pages[pages.length - 1]).toContain("ÉDITIONS FABS-CI");
    expect(pages.flat().filter((t) => t.startsWith("RCCM")).length).toBe(1);
    // « Page x / y » sur chaque page.
    pages.forEach((p, i) => expect(p).toContain(`Page ${i + 1} / ${pages.length}`));
    // Toutes les lignes sont présentes, et chaque page qui en porte rappelle l'en-tête du tableau.
    const codes = new Set(pages.flat().filter((t) => /^FABS-CI\d+$/.test(t)));
    expect(codes.size).toBe(70);
    for (const p of pages) {
      if (p.some((t) => /^FABS-CI\d+$/.test(t))) expect(p.filter((t) => t === "DÉSIGNATION")).toHaveLength(1);
    }
    expect(pages.flat().join(" ").includes("FCFA")).toBe(false);
  });
});

describe("Bon de réception : état calculé", () => {
  it("affiche COMPLÈTE ou PARTIELLE quand la quantité commandée existe", async () => {
    const rendu = async (quantite_commandee: number) => {
      const data = buildAchatPdfData(achat, [{ ...ligne, quantite_commandee }]);
      const doc = new BonReceptionDocument(buildBonReceptionModel(data));
      await doc.init();
      await doc.drawContent();
      return (await textesParPage(await doc.getBytes())).flat();
    };
    const complet = await rendu(5005);
    expect(complet).toContain("COMPLÈTE");
    expect(complet).not.toContain("PARTIELLE");
    const partiel = await rendu(6000);
    expect(partiel).toContain("PARTIELLE");
    expect(partiel).not.toContain("COMPLÈTE");
    expect(partiel).toContain("6 000");
  });
});

describe("Autres documents inchangés", () => {
  it("un bon de commande garde ses montants, son total et son pied avec banques", async () => {
    const doc = new CommercialDocument(
      { id: "c1", type: "Bon de Livraison", reference: "BL-2026-00001", date: "2026-08-14", client: { nom: "LIBRAIRIE TEST" } },
      { sousTotal: 10000, totalAPayer: 10000, montantLettres: "dix mille francs CFA" },
    );
    await doc.init();
    expect(doc.page).toBeDefined();
    const pages = await textesParPage(await doc.getBytes());
    expect(pages.flat()).toContain("BON DE LIVRAISON");
    expect(pages.flat()).toContain("BANQUES");
  });
});

describe("Bon de réception : commandes fournisseurs (0149)", () => {
  it("2e réception d'une commande : commande, dépôt, déjà reçu, reste et état COMPLÈTE", async () => {
    const l2 = { ...ligne, quantite: 2005, quantite_commandee: 5005, quantite_deja_recue: 3000 };
    const doc = new BonReceptionDocument(
      buildBonReceptionModel(
        buildAchatPdfData(achat, [l2], { commandeReference: "CF-2026-00001", depotNom: "Magasin central" }),
      ),
    );
    await doc.init();
    await doc.drawContent();
    const pages = await textesParPage(await doc.getBytes());
    const tout = pages.flat();
    for (const t of ["Commande :", "|CF|26|1", "Dépôt :", "Magasin central", "Quantité déjà reçue", "Quantité reçue (ce bon)", "Reste à recevoir", "COMPLÈTE"]) {
      expect(tout, t).toContain(t);
    }
    expect(compte(pages, "5 005")).toBe(2); // colonne commandée + récapitulatif
    expect(compte(pages, "3 000")).toBe(1);
    for (const terme of TERMES_FINANCIERS) expect(tout.join(" | ").includes(terme), terme).toBe(false);
  });

  it("approvisionnement direct validé : prévu contre reçu → PARTIELLE, sans lignes de suivi de commande", async () => {
    const m = buildBonReceptionModel(
      buildAchatPdfData(achat, [{ ...ligne, quantite: 800, quantite_commandee: 1000, quantite_deja_recue: 0 }]),
    );
    expect(m.etat).toBe("PARTIELLE");
    expect(m.fournisseur.commandeReference).toBeNull();
  });
});
