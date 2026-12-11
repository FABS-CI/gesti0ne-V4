// Bon de Réception (approvisionnement) : logique pure, sans dessin.
// Le BR est un document de contrôle de quantités : il ne porte AUCUN montant.
import { formatDate } from "@/lib/format";
import { formatDocumentReference } from "@/lib/document-reference";

export const BR_TITRE = "BON DE RÉCEPTION";
export const BR_INCONNU = "—";
export const BR_FUSEAU = "Africa/Abidjan";

/** Deux états seulement : la réception est complète ou partielle. */
export type EtatReception = "COMPLÈTE" | "PARTIELLE";
export const ETATS_RECEPTION: readonly EtatReception[] = ["COMPLÈTE", "PARTIELLE"];

/** Données acceptées en entrée (sous-ensemble des données d'approvisionnement). */
export type BonReceptionInput = {
  id?: string | undefined;
  br_id?: string | undefined;
  reference: string;
  date: string;
  /** Horodatage de création de l'approvisionnement (achat.created_at). */
  createdAt?: string | null | undefined;
  clientNom?: string | null | undefined;
  villeClient?: string | null | undefined;
  representant?: string | null | undefined;
  clientTel?: string | null | undefined;
  adresseClient?: string | null | undefined;
  /** Référence du document remis par le fournisseur (achat.reference_fournisseur). */
  referenceFournisseur?: string | null | undefined;
  /** Commande fournisseur d'origine (réception d'une commande). */
  commandeReference?: string | null | undefined;
  /** Dépôt de destination. */
  depotNom?: string | null | undefined;
  notes?: string | null | undefined;
  lignes?:
    | Array<{
        codeArticle?: string | null | undefined;
        reference?: string | null | undefined;
        qte?: number | null | undefined;
        /** Quantité commandée : affichée seulement si elle est connue, jamais déduite. */
        qteCommandee?: number | null | undefined;
        /** Quantité déjà reçue avant ce bon (réceptions précédentes de la commande). */
        qteDejaRecue?: number | null | undefined;
      }>
    | undefined;
};

export type BonReceptionLigne = {
  num: number;
  code: string;
  designation: string;
  qteCommandee: number | null;
  qteRecue: number;
  qteDejaRecue: number | null;
};

export type BonReceptionTotaux = {
  totalCommandee: number | null;
  totalRecue: number;
  /** Reçu avant ce bon ; 0 sans réception précédente, null si inconnu. */
  totalDejaRecue: number | null;
};

export type BonReceptionModel = {
  id: string;
  reference: string;
  referenceAffichee: string;
  dateReception: string;
  heureReception: string;
  fournisseur: {
    nom: string;
    ville: string;
    representant: string;
    telephone: string;
    adresse: string | null;
    referenceDocument: string | null;
    commandeReference: string | null;
    depotNom: string | null;
  };
  lignes: BonReceptionLigne[];
  totaux: BonReceptionTotaux;
  etat: EtatReception | null;
};

const nombreConnu = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const texte = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};

/** Quantité entière avec séparateur de milliers par espace simple : 5 005. */
export function formatQuantite(n: number): string {
  const entier = Math.round(n);
  const signe = entier < 0 ? "-" : "";
  return signe + String(Math.abs(entier)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Quantité d'une cellule du tableau : vide quand elle n'existe pas dans le système. */
export const formatQuantiteCellule = (n: number | null): string => (n === null ? "" : formatQuantite(n));

/** Quantité du récapitulatif : « — » quand elle est inconnue. */
export const formatQuantiteRecap = (n: number | null): string => (n === null ? BR_INCONNU : formatQuantite(n));

/** Heure de réception (HH:MM, fuseau d'Abidjan) tirée de created_at, jamais de l'heure d'impression. */
export function formatHeureReception(createdAt: string | null | undefined): string {
  if (!createdAt) return BR_INCONNU;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return BR_INCONNU;
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: BR_FUSEAU,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const h = parts.find((p) => p.type === "hour")?.value ?? "";
  const m = parts.find((p) => p.type === "minute")?.value ?? "";
  return h && m ? `${h}:${m}` : BR_INCONNU;
}

export function formatDateReception(date: string | null | undefined): string {
  if (!date) return BR_INCONNU;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) return date;
  const out = formatDate(date);
  return out === "—" ? date : out;
}

export function computeTotaux(lignes: BonReceptionLigne[]): BonReceptionTotaux {
  const somme = (lire: (l: BonReceptionLigne) => number | null): number | null => {
    if (lignes.length === 0) return null;
    let total = 0;
    for (const l of lignes) {
      const v = lire(l);
      if (v === null) return null; // une seule valeur manquante rend le total inconnu
      total += v;
    }
    return total;
  };
  return {
    totalCommandee: somme((l) => l.qteCommandee),
    totalRecue: lignes.reduce((s, l) => s + l.qteRecue, 0),
    totalDejaRecue: somme((l) => l.qteDejaRecue ?? 0),
  };
}

/**
 * État de réception : calculé seulement quand les quantités commandées sont
 * réellement connues ; sinon null (le PDF affiche « — », jamais un état inventé).
 */
export function computeEtat(totaux: BonReceptionTotaux): EtatReception | null {
  if (totaux.totalCommandee === null || totaux.totalDejaRecue === null) return null;
  // Cumul : une 2e réception qui solde la commande est COMPLÈTE.
  if (totaux.totalDejaRecue + totaux.totalRecue < totaux.totalCommandee) return "PARTIELLE";
  return "COMPLÈTE";
}

export function buildBonReceptionModel(data: BonReceptionInput): BonReceptionModel {
  const lignes: BonReceptionLigne[] = (data.lignes ?? []).map((l, i) => ({
    num: i + 1,
    code: texte(l.codeArticle) ?? "",
    designation: texte(l.reference) ?? "",
    qteCommandee: nombreConnu(l.qteCommandee),
    qteRecue: nombreConnu(l.qte) ?? 0,
    qteDejaRecue: nombreConnu(l.qteDejaRecue),
  }));
  const totaux = computeTotaux(lignes);
  return {
    id: data.br_id || data.id || "achat-id",
    reference: data.reference,
    referenceAffichee: formatDocumentReference(data.reference),
    dateReception: formatDateReception(data.date),
    heureReception: formatHeureReception(data.createdAt),
    fournisseur: {
      nom: texte(data.clientNom) ?? BR_INCONNU,
      ville: texte(data.villeClient) ?? BR_INCONNU,
      representant: texte(data.representant) ?? BR_INCONNU,
      telephone: texte(data.clientTel) ?? BR_INCONNU,
      adresse: texte(data.adresseClient),
      referenceDocument: texte(data.referenceFournisseur),
      commandeReference: texte(data.commandeReference) ? formatDocumentReference(texte(data.commandeReference)!) : null,
      depotNom: texte(data.depotNom),
    },
    lignes,
    totaux,
    etat: computeEtat(totaux),
  };
}
