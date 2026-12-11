// Suivi des approvisionnements (0147) : nature, quantités et état de chaque ligne de la
// liste. Règles pures (sans base) partagées par la liste, la fiche et le formulaire.
// Seules les réceptions validées comptent ; jamais les brouillons ni les annulées.
import type {
  Achat,
  AchatLigne,
  CommandeFournisseurSuivi,
  EtatReceptionCommande,
} from "@/lib/achats-api";

export type NatureAppro = "commande" | "reception" | "direct";

export const NATURE_APPRO_LABEL: Record<NatureAppro, string> = {
  commande: "Commande fournisseur",
  reception: "Réception de commande",
  direct: "Approvisionnement direct",
};

export const ETAT_RECEPTION_LABEL: Record<EtatReceptionCommande, string> = {
  en_attente: "En attente",
  partielle: "Partielle",
  complete: "Complète",
};

export function natureAppro(a: Pick<Achat, "est_commande" | "commande_achat_id">): NatureAppro {
  if (a.est_commande) return "commande";
  if (a.commande_achat_id) return "reception";
  return "direct";
}

/** Statuts qui font entrer la marchandise en stock (réception validée). */
export const STATUTS_RECEPTION_VALIDEE = ["recu", "paye"] as const;
export const estReceptionValidee = (statut: string) =>
  (STATUTS_RECEPTION_VALIDEE as readonly string[]).includes(statut);

/** État à partir du commandé et du cumul reçu : jamais d'état sans quantité commandée connue. */
export function etatReception(
  commandee: number | null,
  recueCumulee: number,
): EtatReceptionCommande | null {
  if (commandee === null) return null;
  if (recueCumulee <= 0) return "en_attente";
  return recueCumulee >= commandee ? "complete" : "partielle";
}

export type SuiviAppro = {
  nature: NatureAppro;
  /** null : quantité commandée inconnue (approvisionnement d'avant 0147). */
  commandee: number | null;
  /** Commande : cumul validé. Réception ou direct : quantité de ce document. */
  recue: number;
  /** Reste à recevoir après ce document ; null si inconnu (brouillon, ancien approvisionnement). */
  reste: number | null;
  etat: EtatReceptionCommande | null;
};

const somme = (
  ls: AchatLigne[],
  lire: (l: AchatLigne) => number | null | undefined,
): number | null => {
  let total = 0;
  for (const l of ls) {
    const v = lire(l);
    if (v === null || v === undefined) return null;
    total += Number(v);
  }
  return total;
};

/**
 * Quantités et état d'une ligne de la liste.
 * - Commande : vue de suivi (cumul des réceptions validées).
 * - Réception : commandé et déjà reçu figés à la validation ; brouillon → reste et état inconnus.
 * - Direct : quantité prévue contre quantité reçue ; ancien approvisionnement → « — ».
 */
export function suiviAppro(
  a: Achat,
  lignes: AchatLigne[],
  commande?: CommandeFournisseurSuivi,
): SuiviAppro {
  const nature = natureAppro(a);
  const recue = lignes.reduce((s, l) => s + Number(l.quantite || 0), 0);
  if (nature === "commande") {
    const commandee =
      commande?.quantite_commandee ?? lignes.reduce((s, l) => s + Number(l.quantite || 0), 0);
    const cumul = commande?.quantite_recue ?? 0;
    return {
      nature,
      commandee,
      recue: cumul,
      reste: Math.max(commandee - cumul, 0),
      etat: etatReception(commandee, cumul),
    };
  }
  const commandee = lignes.length ? somme(lignes, (l) => l.quantite_commandee) : null;
  if (nature === "reception") {
    const deja = estReceptionValidee(a.statut) ? somme(lignes, (l) => l.quantite_deja_recue) : null;
    if (commandee === null || deja === null)
      return { nature, commandee, recue, reste: null, etat: null };
    return {
      nature,
      commandee,
      recue,
      reste: Math.max(commandee - deja - recue, 0),
      etat: etatReception(commandee, deja + recue),
    };
  }
  if (commandee === null) return { nature, commandee, recue, reste: null, etat: null };
  return {
    nature,
    commandee,
    recue,
    reste: Math.max(commandee - recue, 0),
    etat: etatReception(commandee, recue),
  };
}

export type FiltreSuivi = "tous" | "en_attente" | "partielle" | "complete" | "direct" | "commande";

export const FILTRES_SUIVI: Array<{ value: FiltreSuivi; label: string }> = [
  { value: "tous", label: "Tous" },
  { value: "commande", label: "Commandes fournisseurs" },
  { value: "en_attente", label: "En attente" },
  { value: "partielle", label: "Réceptions partielles" },
  { value: "complete", label: "Réceptions complètes" },
  { value: "direct", label: "Approvisionnements directs" },
];

export function correspondAuFiltre(s: SuiviAppro, statut: string, filtre: FiltreSuivi): boolean {
  switch (filtre) {
    case "tous":
      return true;
    case "direct":
      return s.nature === "direct";
    case "commande":
      return s.nature === "commande";
    case "en_attente":
      // Commande sans réception validée, ou réception encore en brouillon.
      return (
        (s.nature === "commande" && s.etat === "en_attente" && statut === "commande") ||
        statut === "brouillon"
      );
    default:
      return s.nature !== "direct" && s.etat === filtre;
  }
}

/** Reste à recevoir d'une ligne du formulaire : commandé − déjà reçu − reçu aujourd'hui. */
export const resteARecevoir = (commandee: number, dejaRecue: number, recueAujourdhui: number) =>
  commandee - dejaRecue - recueAujourdhui;
