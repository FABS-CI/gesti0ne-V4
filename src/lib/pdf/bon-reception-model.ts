// Modèle de données du BON DE RÉCEPTION (document logistique, sans aucun montant).
// Pur : aucune dépendance PDF, donc testable seul. Rien n'est inventé : une quantité
// absente du système reste « non renseignée » (undefined), jamais remplacée par 0.

export type BonReceptionLigne = {
  codeArticle?: string;
  designation: string;
  /** Quantité commandée au fournisseur ; undefined tant que le système ne la fournit pas. */
  qteCommandee?: number;
  /** Quantité réellement réceptionnée. */
  qteRecue: number;
  /** Quantité refusée ; undefined tant que le système ne la fournit pas. */
  qteRefusee?: number;
};

export type BonReceptionFournisseur = {
  nom: string;
  ville?: string;
  representant?: string;
  telephone?: string;
  adresse?: string;
  /** Référence du document du fournisseur (bon de livraison / facture fournisseur). */
  refDocument?: string;
};

export type BonReceptionData = {
  id: string;
  reference: string;
  /** Date de réception (ISO ou JJ/MM/AAAA). */
  date: string;
  /** Heure de réception « HH:mm » ; absente si elle n'est pas connue. */
  heure?: string;
  fournisseur: BonReceptionFournisseur;
  lignes: BonReceptionLigne[];
  observations?: string;
};

export type EtatReception = "complete" | "partielle" | "reserves";

export const ETAT_RECEPTION_LABEL: Record<EtatReception, string> = {
  complete: "RÉCEPTION COMPLÈTE",
  partielle: "RÉCEPTION PARTIELLE",
  reserves: "RÉCEPTION AVEC RÉSERVES",
};

export type TotauxReception = {
  references: number;
  /** null = aucune quantité commandée connue (on n'affiche pas de total fictif). */
  commandee: number | null;
  recue: number;
  refusee: number | null;
};

const estNombre = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Somme des seules valeurs connues ; null si aucune ligne ne la renseigne. */
function sommeConnue(valeurs: Array<number | undefined>): number | null {
  const connues = valeurs.filter(estNombre);
  return connues.length === 0 ? null : connues.reduce((s, v) => s + v, 0);
}

export function totauxReception(lignes: BonReceptionLigne[]): TotauxReception {
  return {
    references: lignes.length,
    commandee: sommeConnue(lignes.map((l) => l.qteCommandee)),
    recue: lignes.reduce((s, l) => s + (estNombre(l.qteRecue) ? l.qteRecue : 0), 0),
    refusee: sommeConnue(lignes.map((l) => l.qteRefusee)),
  };
}

/**
 * État de la réception, déduit uniquement des quantités réelles :
 *  - une quantité refusée > 0 → avec réserves ;
 *  - sinon, si toutes les quantités commandées sont connues : reçue < commandée sur une
 *    ligne → partielle, sinon → complète ;
 *  - sinon (information absente) → null : le document laisse l'état à cocher à la main.
 */
export function etatReception(lignes: BonReceptionLigne[]): EtatReception | null {
  if (lignes.some((l) => estNombre(l.qteRefusee) && l.qteRefusee > 0)) return "reserves";
  const toutesCommandees = lignes.length > 0 && lignes.every((l) => estNombre(l.qteCommandee));
  if (!toutesCommandees) return null;
  return lignes.some((l) => l.qteRecue < (l.qteCommandee as number)) ? "partielle" : "complete";
}

/** Entier lisible « 5 005 » (espace ordinaire : la police PDF standard n'a pas l'espace fine). */
export function formatQte(n: number | null | undefined): string {
  if (!estNombre(n)) return "";
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** « HH:mm » en heure d'Abidjan depuis un horodatage ISO ; "" si absent ou invalide. */
export function heureReception(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Abidjan",
  });
}
