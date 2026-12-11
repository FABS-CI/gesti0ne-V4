// PDF « BON DE RÉCEPTION » (approvisionnements) : mise en page propre à ce
// document. En-tête sur la première page, pied sur la dernière, aucun montant.
// Contenu : fournisseur, tableau (N°, code, désignation, qté commandée, qté reçue),
// récapitulatif (commandée, reçue, état COMPLÈTE/PARTIELLE), signature du responsable stock.
// Couleurs : uniquement CHARTE (charte-documents.ts) et les teintes neutres de BaseDocument.
import type { PDFFont } from "pdf-lib";
import { COMPANY } from "@/lib/company";
import { CHARTE, isZebraRow } from "./charte-documents";
import { BaseDocument, BODY, COLORS, CONTENT_W, MARGINS, PAGE, roundedRect } from "./base-document";
import {
  BR_TITRE,
  BR_INCONNU,
  formatQuantite,
  formatQuantiteCellule,
  formatQuantiteRecap,
  type BonReceptionLigne,
  type BonReceptionModel,
} from "./bon-reception-model";

type Align = "left" | "center";
type Colonne = { lignes: string[]; width: number; align: Align; valeur: (l: BonReceptionLigne) => string };

// Cinq colonnes : la désignation prend toute la place libérée par QTÉ REFUSÉE.
const NUM_W = 30;
const CODE_W = 88;
const QTE_W = 80;
const COLONNES: Colonne[] = [
  { lignes: ["N°"], width: NUM_W, align: "center", valeur: (l) => String(l.num) },
  { lignes: ["CODE"], width: CODE_W, align: "left", valeur: (l) => l.code },
  { lignes: ["DÉSIGNATION"], width: CONTENT_W - NUM_W - CODE_W - QTE_W * 2, align: "left", valeur: (l) => l.designation },
  { lignes: ["QTÉ", "COMMANDÉE"], width: QTE_W, align: "center", valeur: (l) => formatQuantiteCellule(l.qteCommandee) },
  { lignes: ["QTÉ", "REÇUE"], width: QTE_W, align: "center", valeur: (l) => formatQuantite(l.qteRecue) },
];

/** Haut du contenu : sous l'en-tête (page 1) ou près du bord (pages suivantes). */
const TOP_PAGE_1 = PAGE.h - 108;
const TOP_SUITE = PAGE.h - 34;
/** Limite basse d'une ligne de tableau (aucun pied sur les pages intermédiaires). */
const BAS_TABLEAU = 40;
/** Limite basse des blocs de fin : au-dessus du pied de la dernière page. */
const BAS_BLOCS = 84;
const HEADER_H = 26;
const CELL_SIZE = 10;
const CELL_LH = 12;
const PAD = 5;

export class BonReceptionDocument extends BaseDocument {
  model: BonReceptionModel;
  private encodables: Set<number> | null = null;

  constructor(model: BonReceptionModel) {
    super(
      { id: model.id, type: "Bon de Réception", reference: model.reference, date: model.dateReception, client: { nom: model.fournisseur.nom } },
      { sousTotal: 0, totalAPayer: 0, montantLettres: "" },
    );
    this.model = model;
  }

  /** Chaque page : cadre et filigrane seulement. En-tête et pied sont posés à part. */
  override drawChrome() {
    this.drawFrame();
    this.drawWatermark();
  }

  /** Remplace les caractères que la police ne sait pas écrire (jamais d'échec de génération). */
  private safe(text: string): string {
    if (!this.encodables) this.encodables = new Set(this.fonts.regular.getCharacterSet());
    const set = this.encodables;
    let out = "";
    for (const ch of text.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/[\r\n\t]+/g, " ")) {
      out += set.has(ch.codePointAt(0) ?? 0) ? ch : "?";
    }
    return out;
  }

  private text(t: string, x: number, y: number, size: number, font: PDFFont, color = BODY.donnee) {
    if (!t) return;
    this.page.drawText(this.safe(t), { x, y, size, font, color });
  }

  private width(t: string, size: number, font: PDFFont) {
    return font.widthOfTextAtSize(this.safe(t), size);
  }

  /** Retour à la ligne par mots ; un mot plus large que la colonne est coupé. */
  private wrap(textIn: string, maxW: number, size: number, font: PDFFont): string[] {
    const lines: string[] = [];
    for (const para of textIn.split(/\r?\n/)) {
      const words = this.safe(para).split(/\s+/).filter(Boolean);
      let cur = "";
      for (let word of words) {
        while (font.widthOfTextAtSize(word, size) > maxW && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > maxW) n--;
          if (cur) { lines.push(cur); cur = ""; }
          lines.push(word.slice(0, n));
          word = word.slice(n);
        }
        const test = cur ? `${cur} ${word}` : word;
        if (font.widthOfTextAtSize(test, size) <= maxW) cur = test;
        else { lines.push(cur); cur = word; }
      }
      lines.push(cur);
    }
    return lines.length ? lines : [""];
  }

  /** Place libre demandée : ouvre une nouvelle page si le bloc ne tient pas. */
  private ensure(y: number, height: number, bas: number): number {
    if (y - height >= bas) return y;
    this.addNewPage();
    return TOP_SUITE;
  }

  async drawContent() {
    this.drawEnTete();
    let y = TOP_PAGE_1;
    y = this.drawFournisseur(y);
    y = this.drawTableau(y - 12);
    y = this.drawRecapitulatif(y - 14);
    this.drawSignatureResponsableStock(y - 14);
    this.drawPied();
  }

  /** En-tête : première page uniquement. */
  private drawEnTete() {
    const { bold, regular } = this.fonts;
    const yTop = PAGE.h - 25;
    let logoRight = MARGINS.x;
    if (this.logoImg) {
      const h = 45;
      const w = (this.logoImg.width / this.logoImg.height) * h;
      this.page.drawImage(this.logoImg, { x: MARGINS.x, y: yTop - h, width: w, height: h });
      logoRight = MARGINS.x + w;
    }
    this.text(COMPANY.slogan, MARGINS.x, yTop - 57, 8, bold, COLORS.noir);

    const cartW = 122;
    const cartX = PAGE.w - MARGINS.x - cartW;

    // Titre centré, réduit si besoin pour ne toucher ni le logo ni le cartouche.
    const libre = 2 * Math.min(PAGE.w / 2 - logoRight, cartX - PAGE.w / 2) - 16;
    let size = 24;
    while (size > 14 && this.width(BR_TITRE, size, bold) > libre) size -= 0.5;
    this.text(BR_TITRE, (PAGE.w - this.width(BR_TITRE, size, bold)) / 2, yTop - 30, size, bold, CHARTE.titre);

    // Cartouche : numéro, date et heure de réception.
    this.page.drawRectangle({ x: cartX, y: yTop - 18, width: cartW, height: 18, borderColor: CHARTE.contour, borderWidth: 0.8 });
    const ref = `N° ${this.model.referenceAffichee}`;
    let refSize = 9;
    while (refSize > 6 && this.width(ref, refSize, bold) > cartW - 8) refSize -= 0.5;
    this.text(ref, cartX + (cartW - this.width(ref, refSize, bold)) / 2, yTop - 12, refSize, bold, COLORS.noir);
    const infos: Array<[string, string]> = [
      ["Date de réception :", this.model.dateReception],
      ["Heure de réception :", this.model.heureReception],
    ];
    infos.forEach(([l, v], i) => {
      const y = yTop - 32 - i * 14;
      this.text(l, cartX, y, 7.5, regular, COLORS.noir);
      this.text(v, PAGE.w - MARGINS.x - this.width(v, 9.5, bold), y, 9.5, bold, COLORS.noir);
    });

    this.page.drawLine({
      start: { x: MARGINS.x, y: yTop - 68 },
      end: { x: PAGE.w - MARGINS.x, y: yTop - 68 },
      color: CHARTE.contour,
      thickness: 0.8,
    });
  }

  private drawFournisseur(y: number): number {
    const { bold } = this.fonts;
    const f = this.model.fournisseur;
    const nomLignes = this.wrap(f.nom.toUpperCase(), CONTENT_W - 24, 13, bold).slice(0, 2);
    const colW = (CONTENT_W - 24) / 2;
    const labelW = 78;
    const champs: Array<[string, string]> = [
      ["Ville", f.ville],
      ["Représentant", f.representant],
      ["Téléphone", f.telephone],
    ];
    if (f.adresse) champs.push(["Adresse", f.adresse]);
    if (f.referenceDocument) champs.push(["Réf. document", f.referenceDocument]);
    if (f.commandeReference) champs.push(["Commande", f.commandeReference]);
    if (f.depotNom) champs.push(["Dépôt", f.depotNom]);
    const cellules = champs.map(([l, v]) => ({ l, lignes: this.wrap(v, colW - labelW - 8, 9.5, bold).slice(0, 3) }));
    const rangees: Array<typeof cellules> = [];
    for (let i = 0; i < cellules.length; i += 2) rangees.push(cellules.slice(i, i + 2));
    const hRangee = (r: typeof cellules) => Math.max(...r.map((c) => c.lignes.length)) * 11.5 + 3;
    const boxH = 24 + nomLignes.length * 15 + 6 + rangees.reduce((s, r) => s + hRangee(r), 0) + 6;

    roundedRect(this.page, MARGINS.x, y - boxH, CONTENT_W, boxH, 6, { color: CHARTE.zebra, borderColor: CHARTE.contour, borderWidth: 0.8 });
    this.text("FOURNISSEUR", MARGINS.x + 12, y - 15, 8, bold, CHARTE.contour);
    let cy = y - 32;
    nomLignes.forEach((l) => { this.text(l, MARGINS.x + 12, cy, 13, bold); cy -= 15; });
    cy -= 4;
    for (const r of rangees) {
      r.forEach((c, i) => {
        const x = MARGINS.x + 12 + i * colW;
        this.text(`${c.l} :`, x, cy, 8.5, bold, BODY.ardoise);
        c.lignes.forEach((l, j) => this.text(l, x + labelW, cy - j * 11.5, 9.5, bold));
      });
      cy -= hRangee(r);
    }
    return y - boxH;
  }

  private drawEnTeteTableau(y: number) {
    const { bold } = this.fonts;
    this.page.drawRectangle({ x: MARGINS.x, y: y - HEADER_H, width: CONTENT_W, height: HEADER_H, color: CHARTE.enTete, borderColor: CHARTE.contour, borderWidth: 0.8 });
    let x = MARGINS.x;
    COLONNES.forEach((col, idx) => {
      if (idx > 0) this.page.drawLine({ start: { x, y }, end: { x, y: y - HEADER_H }, color: CHARTE.enTeteTexte, thickness: 0.5, opacity: 0.5 });
      const n = col.lignes.length;
      col.lignes.forEach((t, j) => {
        const w = this.width(t, 8, bold);
        const tx = col.align === "center" ? x + (col.width - w) / 2 : x + PAD;
        const ty = y - HEADER_H / 2 - 3 + ((n - 1) / 2 - j) * 9.5;
        this.text(t, tx, ty, 8, bold, CHARTE.enTeteTexte);
      });
      x += col.width;
    });
  }

  /** Tableau : en-tête répété sur chaque page, une ligne n'est jamais coupée. */
  private drawTableau(yStart: number): number {
    const { bold } = this.fonts;
    const lignes = this.model.lignes;
    let y = this.ensure(yStart, HEADER_H + 22, BAS_TABLEAU);
    this.drawEnTeteTableau(y);
    y -= HEADER_H;

    lignes.forEach((ligne, i) => {
      const cellules = COLONNES.map((col) => this.wrap(col.valeur(ligne), col.width - PAD * 2, CELL_SIZE, bold));
      const rowH = Math.max(22, Math.max(...cellules.map((c) => c.length)) * CELL_LH + 8);
      if (y - rowH < BAS_TABLEAU) {
        this.addNewPage();
        y = TOP_SUITE;
        this.drawEnTeteTableau(y);
        y -= HEADER_H;
      }
      if (isZebraRow(i)) this.page.drawRectangle({ x: MARGINS.x, y: y - rowH, width: CONTENT_W, height: rowH, color: CHARTE.zebra });

      let x = MARGINS.x;
      COLONNES.forEach((col, c) => {
        (cellules[c] ?? []).forEach((t, j) => {
          const w = bold.widthOfTextAtSize(t, CELL_SIZE);
          const tx = col.align === "center" ? x + (col.width - w) / 2 : x + PAD;
          this.text(t, tx, y - 14 - j * CELL_LH, CELL_SIZE, bold);
        });
        x += col.width;
      });

      // Traits verticaux et trait bas de la ligne.
      let vx = MARGINS.x;
      for (let c = 0; c <= COLONNES.length; c++) {
        const bord = c === 0 || c === COLONNES.length;
        this.page.drawLine({ start: { x: vx, y }, end: { x: vx, y: y - rowH }, color: bord ? CHARTE.contour : CHARTE.traitInterne, thickness: bord ? 0.8 : 0.5 });
        vx += COLONNES[c]?.width ?? 0;
      }
      const dernier = i === lignes.length - 1;
      this.page.drawLine({
        start: { x: MARGINS.x, y: y - rowH },
        end: { x: MARGINS.x + CONTENT_W, y: y - rowH },
        color: dernier ? CHARTE.contour : CHARTE.traitInterne,
        thickness: dernier ? 0.8 : 0.5,
      });
      y -= rowH;
    });
    return y;
  }

  /** Récapitulatif compact : deux quantités à gauche, l'état de réception à droite. */
  private drawRecapitulatif(yStart: number): number {
    const { bold } = this.fonts;
    const t = this.model.totaux;
    const rows: Array<[string, string]> = [["Quantité totale commandée", formatQuantiteRecap(t.totalCommandee)]];
    // Réception d'une commande : on rappelle ce qui était déjà reçu et ce qui reste,
    // sinon « COMPLÈTE » avec moins que le commandé serait incompréhensible.
    const suiviCommande = !!this.model.fournisseur.commandeReference;
    if (suiviCommande) rows.push(["Quantité déjà reçue", formatQuantiteRecap(t.totalDejaRecue)]);
    rows.push([suiviCommande ? "Quantité reçue (ce bon)" : "Quantité totale reçue", formatQuantite(t.totalRecue)]);
    if (suiviCommande) {
      const reste = t.totalCommandee === null || t.totalDejaRecue === null ? null : Math.max(t.totalCommandee - t.totalDejaRecue - t.totalRecue, 0);
      rows.push(["Reste à recevoir", formatQuantiteRecap(reste)]);
    }
    const TITRE_H = 20, ROW_H = 18;
    const boxH = TITRE_H + rows.length * ROW_H + 10;
    const y = this.ensure(yStart, boxH, BAS_BLOCS);
    const gaucheW = CONTENT_W * 0.6;

    roundedRect(this.page, MARGINS.x, y - boxH, CONTENT_W, boxH, 6, { color: BODY.blanc, borderColor: CHARTE.contour, borderWidth: 0.8 });
    roundedRect(this.page, MARGINS.x, y - TITRE_H, CONTENT_W, TITRE_H, { tl: 6, tr: 6 }, { color: CHARTE.zebra });
    this.page.drawLine({ start: { x: MARGINS.x, y: y - TITRE_H }, end: { x: MARGINS.x + CONTENT_W, y: y - TITRE_H }, color: CHARTE.contour, thickness: 0.6 });
    this.text("RÉCAPITULATIF DE RÉCEPTION", MARGINS.x + 12, y - 13.5, 9, bold, CHARTE.contour);

    rows.forEach(([l, v], i) => {
      const ry = y - TITRE_H - 5 - i * ROW_H;
      if (i > 0) this.page.drawLine({ start: { x: MARGINS.x + 12, y: ry }, end: { x: MARGINS.x + gaucheW - 12, y: ry }, color: CHARTE.traitInterne, thickness: 0.4 });
      this.text(l, MARGINS.x + 12, ry - 12.5, 9, bold, BODY.ardoise);
      this.text(v, MARGINS.x + gaucheW - 12 - this.width(v, 10.5, bold), ry - 12.5, 10.5, bold);
    });

    // État de réception : COMPLÈTE ou PARTIELLE, calculé ; « — » si la quantité commandée est inconnue.
    const sx = MARGINS.x + gaucheW;
    this.page.drawLine({ start: { x: sx, y: y - TITRE_H - 6 }, end: { x: sx, y: y - boxH + 6 }, color: CHARTE.traitInterne, thickness: 0.6 });
    this.text("ÉTAT DE RÉCEPTION", sx + 14, y - TITRE_H - 16, 8.5, bold, BODY.ardoise);
    this.text(this.model.etat ?? BR_INCONNU, sx + 14, y - TITRE_H - 36, 14, bold, CHARTE.contour);
    return y - boxH;
  }

  /** Zone de signature unique : LE RESPONSABLE STOCK, assez grande pour signer et apposer un cachet. */
  private drawSignatureResponsableStock(yStart: number): number {
    const { bold, regular } = this.fonts;
    const TITRE_H = 20;
    const H = 132;
    const y = this.ensure(yStart, H, BAS_BLOCS);
    const x = MARGINS.x;

    roundedRect(this.page, x, y - H, CONTENT_W, H, 6, { color: BODY.blanc, borderColor: CHARTE.contour, borderWidth: 0.8 });
    roundedRect(this.page, x, y - TITRE_H, CONTENT_W, TITRE_H, { tl: 6, tr: 6 }, { color: CHARTE.zebra });
    this.page.drawLine({ start: { x, y: y - TITRE_H }, end: { x: x + CONTENT_W, y: y - TITRE_H }, color: CHARTE.contour, thickness: 0.6 });
    this.text("LE RESPONSABLE STOCK", x + 12, y - 13.5, 9, bold, CHARTE.contour);

    // Gauche : nom et date sur pointillés. Droite : grand espace pour signature et cachet.
    const gaucheW = CONTENT_W * 0.46;
    const pointilles = (label: string, ly: number) => {
      this.text(label, x + 12, ly, 9, regular, BODY.ardoise);
      const lx = x + 12 + this.width(label, 9, regular) + 4;
      this.page.drawLine({ start: { x: lx, y: ly - 1 }, end: { x: x + gaucheW - 10, y: ly - 1 }, color: BODY.ardoise, thickness: 0.4, dashArray: [1, 2] });
    };
    pointilles("Nom et prénom :", y - TITRE_H - 30);
    pointilles("Date :", y - TITRE_H - 62);

    const sx = x + gaucheW;
    this.page.drawLine({ start: { x: sx, y: y - TITRE_H - 6 }, end: { x: sx, y: y - H + 6 }, color: CHARTE.traitInterne, thickness: 0.6 });
    this.text("Signature et cachet :", sx + 12, y - TITRE_H - 16, 9, regular, BODY.ardoise);
    return y - H;
  }

  /** Pied compact, sans coordonnées bancaires : dernière page uniquement. */
  private drawPied() {
    const { bold, regular } = this.fonts;
    const pages = this.doc.getPages();
    const derniere = pages[pages.length - 1];
    if (!derniere) return;
    this.page = derniere;
    this.page.drawLine({ start: { x: MARGINS.x, y: 70 }, end: { x: PAGE.w - MARGINS.x, y: 70 }, color: CHARTE.contour, thickness: 0.8 });
    const y = 57;
    const s = 8;
    this.text("ÉDITIONS FABS-CI", MARGINS.x, y, s + 1, bold, COLORS.noir);
    this.text("BP 693 Bingerville - Côte d'Ivoire", MARGINS.x, y - 10, s, regular, COLORS.noir);
    this.text(`RCCM : ${COMPANY.rccm}`, MARGINS.x, y - 19, s, regular, COLORS.noir);
    this.text(`NCC : ${COMPANY.ncc}`, MARGINS.x, y - 28, s, regular, COLORS.noir);

    const cx = MARGINS.x + CONTENT_W / 2;
    this.text("CONTACT", cx, y, s + 1, bold, COLORS.noir);
    this.text("Tél : +225 07 59 73 71 23 / 01 50 48 51 88", cx, y - 10, s, regular, COLORS.noir);
    const label = "Email : ";
    const lw = this.width(label, s, regular);
    const mails = ["edition693fabs@gmail.com", "info@editions-fabsci.net"];
    this.text(label, cx, y - 19, s, regular, COLORS.noir);
    mails.forEach((m, i) => {
      this.text(m, cx + lw, y - 19 - i * 9, s, regular, COLORS.noir);
      this.addMailtoLink(m, cx + lw, y - 19 - i * 9, s);
    });
  }
}
