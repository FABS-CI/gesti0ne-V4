// BON DE RÉCEPTION — document logistique ÉDITIONS FABS-CI (A4 portrait, pdf-lib).
//
// Modèle PROPRE au bon de réception : il hérite seulement des outils du moteur
// (polices, logo, filigrane, texte à la ligne) et redéfinit l'en-tête, le pied, le
// tableau et les blocs. Aucun autre document ne passe par ce fichier, et celui-ci ne
// modifie aucun composant partagé.
//
// Aucun montant : ni P.U., ni total, ni montant en lettres. Les couleurs viennent de la
// charte commune (`CHARTE`), jamais de valeurs répétées ici.
//
// Pagination : en-tête sur la première page seulement, pied de page sur la dernière
// seulement, en-tête de tableau répété, aucune ligne d'article coupée entre deux pages.
import { COMPANY } from "@/lib/company";
import { formatDocumentReference } from "@/lib/document-reference";
import { formatDate } from "@/lib/format";
import {
  BaseDocument,
  BODY,
  COLORS,
  CONTENT_W,
  MARGINS,
  PAGE,
  roundedRect,
  type DocBase,
  type DocTotals,
} from "./base-document";
import { CHARTE, isZebraRow } from "./charte-documents";
import {
  ETAT_RECEPTION_LABEL,
  etatReception,
  formatQte,
  totauxReception,
  type BonReceptionData,
  type BonReceptionLigne,
} from "./bon-reception-model";

/** Plus bas point d'une ligne de tableau sur une page qui n'est pas la dernière. */
const BAS_PAGE = 40;
/** Au-dessus du pied de page (trait à y = 70) : limite des blocs de fin de document. */
const BAS_AVEC_PIED = 84;
/** Haut du contenu sur une page sans en-tête. */
const HAUT_PAGE_SUITE = PAGE.h - 40;
/** Haut du contenu sur la première page, sous l'en-tête (trait à y = PAGE.h - 95). */
const HAUT_PAGE_1 = PAGE.h - 112;

const TOTAUX_VIDES: DocTotals = { sousTotal: 0, totalAPayer: 0, montantLettres: "" };

/** Enveloppe minimale attendue par le moteur ; aucun montant n'y figure. */
function versDocBase(br: BonReceptionData): DocBase {
  return {
    id: br.id,
    type: "Bon de Réception",
    reference: br.reference,
    date: br.date,
    heure: br.heure,
    client: { nom: br.fournisseur.nom },
  };
}

export class BonReceptionDocument extends BaseDocument {
  private readonly br: BonReceptionData;

  constructor(br: BonReceptionData) {
    super(versDocBase(br), TOTAUX_VIDES);
    this.br = br;
  }

  // ── Pages ──────────────────────────────────────────────────────────────────

  /** Cadre et filigrane sur chaque page ; l'en-tête seulement sur la première. */
  drawChrome() {
    this.drawFrame();
    this.drawWatermark();
    if (this.doc.getPageCount() === 1) this.drawHeader();
    // Pas de pied ici : il n'est posé que sur la dernière page (voir drawContent).
  }

  /** Écrit un texte (noir par défaut) ; seul point d'entrée du texte du bon. */
  private texte(
    t: string,
    x: number,
    y: number,
    size: number,
    gras = false,
    color = BODY.donnee,
  ) {
    this.page.drawText(t, { x, y, size, font: gras ? this.fonts.bold : this.fonts.regular, color });
  }

  private largeur(t: string, size: number, gras = false) {
    return (gras ? this.fonts.bold : this.fonts.regular).widthOfTextAtSize(t, size);
  }

  private lignesTexte(t: string, width: number, size: number, gras = false) {
    return this.wrapText(t, width, size, gras ? this.fonts.bold : this.fonts.regular);
  }

  // ── A. En-tête ─────────────────────────────────────────────────────────────

  drawHeader() {
    const yTop = PAGE.h - 25;

    if (this.logoImg) {
      const h = 50;
      const w = (this.logoImg.width / this.logoImg.height) * h;
      this.page.drawImage(this.logoImg, { x: MARGINS.x, y: yTop - h, width: w, height: h });
      this.texte(COMPANY.slogan, MARGINS.x, yTop - h - 11, 7.5, true);
    }

    const titre = "BON DE RÉCEPTION";
    const tSize = 20;
    this.page.drawText(titre, {
      x: (PAGE.w - this.largeur(titre, tSize, true)) / 2,
      y: yTop - 30,
      size: tSize,
      font: this.fonts.bold,
      color: CHARTE.contour,
    });

    // Numéro, date et heure : colonne de droite.
    const refAffichee = formatDocumentReference(this.data.reference);
    const refTexte = `N° ${refAffichee}`;
    const boiteW = 140;
    const boiteX = PAGE.w - MARGINS.x - boiteW;
    this.page.drawRectangle({
      x: boiteX,
      y: yTop - 18,
      width: boiteW,
      height: 18,
      borderColor: CHARTE.enTete,
      borderWidth: 0.8,
    });
    this.texte(refTexte, boiteX + (boiteW - this.largeur(refTexte, 9.5, true)) / 2, yTop - 12.5, 9.5, true);

    const date = this.formatDateReception(this.data.date);
    const details: Array<[string, string]> = [["Date de réception", date]];
    if (this.data.heure) details.push(["Heure de réception", this.data.heure]);
    details.forEach(([lib, val], i) => {
      const y = yTop - 34 - i * 14;
      this.texte(`${lib} :`, boiteX, y, 8);
      this.texte(val, PAGE.w - MARGINS.x - this.largeur(val, 9.5, true), y, 9.5, true);
    });

    this.page.drawLine({
      start: { x: MARGINS.x, y: yTop - 70 },
      end: { x: PAGE.w - MARGINS.x, y: yTop - 70 },
      color: CHARTE.enTete,
      thickness: 1,
    });
  }

  private formatDateReception(d: string) {
    if (!d) return "—";
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(d)) return d;
    const out = formatDate(d);
    return out === "—" ? d : out;
  }

  // ── Pied de page (dernière page seulement) ─────────────────────────────────

  drawFooter() {
    const yBot = 50;
    const taille = 7.5;
    this.page.drawLine({
      start: { x: MARGINS.x, y: 70 },
      end: { x: PAGE.w - MARGINS.x, y: 70 },
      thickness: 0.8,
      color: CHARTE.enTete,
    });

    this.texte("ÉDITIONS FABS-CI", MARGINS.x, yBot, taille + 0.5, true);
    this.texte("BP 693 Bingerville – Côte d'Ivoire", MARGINS.x, yBot - 9, taille);
    this.texte(`RCCM : ${COMPANY.rccm}`, MARGINS.x, yBot - 18, taille);
    this.texte(`NCC : ${COMPANY.ncc}`, MARGINS.x, yBot - 27, taille);

    const cx = MARGINS.x + CONTENT_W * 0.45;
    this.texte("CONTACT", cx, yBot, taille + 0.5, true);
    this.texte("Tél. : +225 07 59 73 71 23 / 01 50 48 51 88", cx, yBot - 9, taille);
    const libelle = "Email : ";
    const lw = this.largeur(libelle, taille);
    const mail1 = "edition693fabs@gmail.com";
    const mail2 = "info@editions-fabsci.net";
    this.texte(libelle, cx, yBot - 18, taille);
    this.texte(mail1, cx + lw, yBot - 18, taille);
    this.texte(mail2, cx + lw, yBot - 27, taille);
    this.addMailtoLink(mail1, cx + lw, yBot - 18, taille);
    this.addMailtoLink(mail2, cx + lw, yBot - 27, taille);
  }

  // ── B. Fournisseur ─────────────────────────────────────────────────────────

  private drawFournisseur(y: number): number {
    const f = this.br.fournisseur;
    const pad = 10;
    const colGap = 14;
    const colW = (CONTENT_W - pad * 2 - colGap) / 2;

    // Champs affichés seulement s'ils existent : on n'invente rien.
    const champs: Array<[string, string]> = [];
    const ajout = (lib: string, v?: string) => {
      if (v && v.trim()) champs.push([lib, v.trim()]);
    };
    ajout("Ville", f.ville);
    ajout("Représentant", f.representant);
    ajout("Téléphone", f.telephone);
    ajout("Adresse", f.adresse);
    ajout("Réf. document fournisseur", f.refDocument);

    const nom = this.lignesTexte(f.nom || "—", CONTENT_W - pad * 2, 12, true);
    const cellules = champs.map(([lib, val]) => ({
      lib,
      lignes: this.lignesTexte(val, colW, 9.5, true),
    }));
    const hCell = (c: { lignes: string[] }) => 11 + c.lignes.length * 11.5 + 3;
    const rangees: Array<typeof cellules> = [];
    for (let i = 0; i < cellules.length; i += 2) rangees.push(cellules.slice(i, i + 2));
    const hRangees = rangees.map((r) => Math.max(...r.map(hCell)));

    const hBoite =
      pad + 10 + nom.length * 14 + 4 + hRangees.reduce((s, h) => s + h, 0) + pad - 3;

    this.reserver(hBoite + 8, y);
    y = this.yCourant;

    roundedRect(this.page, MARGINS.x, y - hBoite, CONTENT_W, hBoite, 6, {
      color: CHARTE.zebra,
      borderColor: CHARTE.traitInterne,
      borderWidth: 0.6,
    });

    let cy = y - pad - 8;
    this.texte("FOURNISSEUR", MARGINS.x + pad, cy, 8, true, CHARTE.enTete);
    cy -= 15;
    nom.forEach((l) => {
      this.texte(l, MARGINS.x + pad, cy, 12, true);
      cy -= 14;
    });
    cy -= 2;
    rangees.forEach((r, i) => {
      r.forEach((c, k) => {
        const cx = MARGINS.x + pad + k * (colW + colGap);
        this.texte(c.lib, cx, cy, 7.5, false, BODY.ardoise);
        c.lignes.forEach((l, j) => this.texte(l, cx, cy - 11 - j * 11.5, 9.5, true));
      });
      cy -= hRangees[i];
    });

    return y - hBoite - 14;
  }

  // ── C. Tableau des articles ────────────────────────────────────────────────

  private colonnes() {
    const num = 28;
    const code = 76;
    const cmd = 70;
    const recue = 62;
    const refusee = 62;
    const designation = CONTENT_W - num - code - cmd - recue - refusee;
    return [
      { key: "num", label: ["N°"], width: num, align: "centre" as const },
      { key: "code", label: ["CODE"], width: code, align: "gauche" as const },
      { key: "designation", label: ["DÉSIGNATION"], width: designation, align: "gauche" as const },
      { key: "cmd", label: ["QTÉ", "COMMANDÉE"], width: cmd, align: "droite" as const },
      { key: "recue", label: ["QTÉ", "REÇUE"], width: recue, align: "droite" as const },
      { key: "refusee", label: ["QTÉ", "REFUSÉE"], width: refusee, align: "droite" as const },
    ];
  }

  private drawEnteteTableau(y: number): number {
    const cols = this.colonnes();
    const h = 26;
    this.page.drawRectangle({
      x: MARGINS.x,
      y: y - h,
      width: CONTENT_W,
      height: h,
      color: CHARTE.enTete,
      borderColor: CHARTE.contour,
      borderWidth: 0.8,
    });
    let x = MARGINS.x;
    cols.forEach((c, idx) => {
      if (idx > 0) {
        this.page.drawLine({
          start: { x, y },
          end: { x, y: y - h },
          color: COLORS.blanc,
          thickness: 0.5,
          opacity: 0.5,
        });
      }
      const nbL = c.label.length;
      c.label.forEach((l, i) => {
        const w = this.largeur(l, 8, true);
        const lx =
          c.align === "gauche" ? x + 5 : c.align === "centre" ? x + (c.width - w) / 2 : x + c.width - w - 6;
        const ly = nbL === 1 ? y - 15.5 : y - 10.5 - i * 9.5;
        this.page.drawText(l, { x: lx, y: ly, size: 8, font: this.fonts.bold, color: CHARTE.enTeteTexte });
      });
      x += c.width;
    });
    return y - h;
  }

  private drawTableau(y: number): number {
    const cols = this.colonnes();
    const taille = 9.5;
    const interligne = 11.5;
    const pad = 5;

    this.reserver(26 + 24, y);
    y = this.yCourant;
    let cy = this.drawEnteteTableau(y);

    const lignes = this.br.lignes;
    lignes.forEach((l, i) => {
      const cellules: Record<string, string[]> = {
        num: [String(i + 1)],
        code: this.lignesTexte(l.codeArticle ?? "", cols[1].width - pad * 2, taille, true),
        designation: this.lignesTexte(l.designation ?? "", cols[2].width - pad * 2, taille),
        cmd: [formatQte(l.qteCommandee)],
        recue: [formatQte(l.qteRecue)],
        refusee: [formatQte(l.qteRefusee)],
      };
      const nbLignes = Math.max(...Object.values(cellules).map((c) => c.length));
      const hLigne = Math.max(22, nbLignes * interligne + 9);

      // Une ligne d'article n'est jamais coupée : elle passe entière à la page suivante.
      if (cy - hLigne < BAS_PAGE) {
        this.nouvellePage();
        cy = this.drawEnteteTableau(HAUT_PAGE_SUITE);
      }

      if (isZebraRow(i)) {
        this.page.drawRectangle({
          x: MARGINS.x,
          y: cy - hLigne,
          width: CONTENT_W,
          height: hLigne,
          color: CHARTE.zebra,
        });
      }

      let x = MARGINS.x;
      [0, ...cols.map((c) => c.width)].forEach((cw, idx) => {
        x += cw;
        const bord = idx === 0 || idx === cols.length;
        this.page.drawLine({
          start: { x, y: cy },
          end: { x, y: cy - hLigne },
          color: bord ? CHARTE.contour : CHARTE.traitInterne,
          thickness: bord ? 0.8 : 0.5,
        });
      });

      x = MARGINS.x;
      cols.forEach((c) => {
        const gras = c.key !== "designation";
        (cellules[c.key] ?? []).forEach((txt, j) => {
          const w = this.largeur(txt, taille, gras);
          const tx =
            c.align === "gauche" ? x + pad : c.align === "centre" ? x + (c.width - w) / 2 : x + c.width - w - 6;
          this.texte(txt, tx, cy - 14.5 - j * interligne, taille, gras);
        });
        x += c.width;
      });

      const derniere = i === lignes.length - 1;
      this.page.drawLine({
        start: { x: MARGINS.x, y: cy - hLigne },
        end: { x: MARGINS.x + CONTENT_W, y: cy - hLigne },
        color: derniere ? CHARTE.contour : CHARTE.traitInterne,
        thickness: derniere ? 0.8 : 0.5,
      });
      cy -= hLigne;
    });

    return cy - 14;
  }

  // ── D. Récapitulatif de réception ──────────────────────────────────────────

  private drawRecap(y: number): number {
    const t = totauxReception(this.br.lignes);
    const etat = etatReception(this.br.lignes);
    const h = 66;
    this.reserver(h + 12, y, BAS_AVEC_PIED);
    y = this.yCourant;

    roundedRect(this.page, MARGINS.x, y - h, CONTENT_W, h, 6, {
      color: CHARTE.zebra,
      borderColor: CHARTE.traitInterne,
      borderWidth: 0.6,
    });
    this.texte("RÉCAPITULATIF DE RÉCEPTION", MARGINS.x + 10, y - 15, 8.5, true, CHARTE.enTete);

    const stats: Array<[string, string]> = [
      ["Nombre de références", formatQte(t.references)],
      ["Qté totale commandée", t.commandee === null ? "—" : formatQte(t.commandee)],
      ["Qté totale réceptionnée", formatQte(t.recue)],
      ["Qté totale refusée", t.refusee === null ? "—" : formatQte(t.refusee)],
    ];
    const cw = (CONTENT_W - 20) / 4;
    stats.forEach(([lib, val], i) => {
      const x = MARGINS.x + 10 + i * cw;
      this.texte(lib, x, y - 29, 7.5, false, BODY.ardoise);
      this.texte(val, x, y - 43, 12, true);
    });

    // État : badge plein si les quantités permettent de le déterminer ; sinon trois
    // cases à cocher par le réceptionnaire (aucune valeur supposée).
    const yEtat = y - 58;
    this.texte("État de réception :", MARGINS.x + 10, yEtat, 8.5, true);
    let x = MARGINS.x + 10 + this.largeur("État de réception :", 8.5, true) + 10;
    if (etat) {
      const lib = ETAT_RECEPTION_LABEL[etat];
      const w = this.largeur(lib, 8.5, true) + 16;
      roundedRect(this.page, x, yEtat - 4, w, 15, 7, { color: CHARTE.enTete });
      this.page.drawText(lib, {
        x: x + 8,
        y: yEtat,
        size: 8.5,
        font: this.fonts.bold,
        color: CHARTE.enTeteTexte,
      });
    } else {
      (["complete", "partielle", "reserves"] as const).forEach((k) => {
        this.page.drawRectangle({
          x,
          y: yEtat - 1,
          width: 8,
          height: 8,
          borderColor: CHARTE.contour,
          borderWidth: 0.8,
          color: COLORS.blanc,
        });
        const lib = ETAT_RECEPTION_LABEL[k];
        this.texte(lib, x + 12, yEtat, 8, true);
        x += 12 + this.largeur(lib, 8, true) + 14;
      });
    }
    return y - h - 14;
  }

  // ── E. Observations / réserves ─────────────────────────────────────────────

  private drawObservations(y: number): number {
    const notes = (this.br.observations ?? "").trim();
    const pad = 10;
    const lignes = notes ? this.lignesTexte(notes, CONTENT_W - pad * 2, 9.5) : [];
    // Au plus une page de texte : au-delà, la suite reste consultable dans l'ERP.
    const MAX_LIGNES = 38;
    const affichees =
      lignes.length > MAX_LIGNES
        ? [...lignes.slice(0, MAX_LIGNES - 1), "… (suite dans l'ERP)"]
        : lignes;
    const hMin = 92;
    const h = Math.max(hMin, 28 + affichees.length * 12.5 + 10);
    this.reserver(h + 12, y, BAS_AVEC_PIED);
    y = this.yCourant;

    roundedRect(this.page, MARGINS.x, y - h, CONTENT_W, h, 6, {
      color: COLORS.blanc,
      borderColor: CHARTE.traitInterne,
      borderWidth: 0.8,
    });
    this.texte("OBSERVATIONS / RÉSERVES", MARGINS.x + pad, y - 15, 8.5, true, CHARTE.enTete);
    this.texte(
      "Produits endommagés · produits manquants · écarts constatés · anomalies de livraison",
      MARGINS.x + pad + this.largeur("OBSERVATIONS / RÉSERVES", 8.5, true) + 8,
      y - 15,
      7,
      false,
      BODY.ardoise,
    );

    if (affichees.length > 0) {
      affichees.forEach((l, i) => this.texte(l, MARGINS.x + pad, y - 32 - i * 12.5, 9.5));
    } else {
      // Zone libre à remplir à la main : traits discrets.
      for (let yy = y - 36; yy > y - h + 8; yy -= 16) {
        this.page.drawLine({
          start: { x: MARGINS.x + pad, y: yy },
          end: { x: MARGINS.x + CONTENT_W - pad, y: yy },
          color: CHARTE.traitInterne,
          thickness: 0.4,
        });
      }
    }
    return y - h - 14;
  }

  // ── F. Signatures ──────────────────────────────────────────────────────────

  private drawZoneSignatures(y: number): number {
    const h = 112;
    this.reserver(h, y, BAS_AVEC_PIED);
    y = this.yCourant;

    const gap = 18;
    const w = (CONTENT_W - gap * 2) / 3;
    const blocs = ["FOURNISSEUR / LIVREUR", "RÉCEPTIONNAIRE", "LA COMPTABILITÉ"];
    blocs.forEach((titre, i) => {
      const x = MARGINS.x + i * (w + gap);
      this.page.drawLine({
        start: { x, y: y - 14 },
        end: { x: x + w, y: y - 14 },
        color: CHARTE.enTete,
        thickness: 1,
      });
      this.texte(titre, x, y - 10, 9, true, CHARTE.contour);

      this.texte("Nom et prénom :", x, y - 32, 8, false, BODY.ardoise);
      this.page.drawLine({
        start: { x: x + this.largeur("Nom et prénom :", 8) + 4, y: y - 33 },
        end: { x: x + w, y: y - 33 },
        color: CHARTE.traitInterne,
        thickness: 0.5,
      });
      this.texte("Date :", x, y - 50, 8, false, BODY.ardoise);
      this.page.drawLine({
        start: { x: x + this.largeur("Date :", 8) + 4, y: y - 51 },
        end: { x: x + w, y: y - 51 },
        color: CHARTE.traitInterne,
        thickness: 0.5,
      });
      this.texte("Signature et cachet", x, y - 68, 8, false, BODY.ardoise);
    });
    return y - h;
  }

  // ── Mise en page ───────────────────────────────────────────────────────────

  /** Ordonnée courante après un éventuel saut de page (lue par les blocs). */
  private yCourant = HAUT_PAGE_1;

  private nouvellePage() {
    this.addNewPage();
    this.yCourant = HAUT_PAGE_SUITE;
  }

  /**
   * Vérifie qu'un bloc de hauteur h tient à partir de y (sans descendre sous `bas`) ;
   * sinon ouvre une nouvelle page. Le résultat est lu dans `yCourant`.
   */
  private reserver(h: number, y: number, bas = BAS_PAGE) {
    if (y - h < bas) this.nouvellePage();
    else this.yCourant = y;
  }

  async drawContent() {
    let y = HAUT_PAGE_1;
    y = this.drawFournisseur(y);
    y = this.drawTableau(y);
    y = this.drawRecap(y);
    y = this.drawObservations(y);
    y = this.drawZoneSignatures(y);
    // Le pied de page n'existe que sur la dernière page : celle où l'on se trouve.
    this.drawFooter();
  }
}

export type { BonReceptionData, BonReceptionLigne };
