import type { ExerciceStatut } from "@/contexts/ExerciceContext";

/** Ancien statut « ouvert » (base) ou statut inconnu : libellé lisible plutôt que vide. */
export const libelleStatut = (s: string): string =>
  STATUT_LABEL[s as ExerciceStatut] ?? (s === "ouvert" ? "Ouvert" : s);

export const estClos = (s: string): boolean => s === "cloture" || s === "archive";

export const STATUT_LABEL: Record<ExerciceStatut, string> = {
  preparation: "Préparation",
  actif: "Actif",
  cloture_en_cours: "Clôture en cours",
  cloture: "Clôturé",
  archive: "Archivé",
};

// Aperçu de clôture (RPC preview_cloture_exercice, migration 0112).
export type PreviewResult = {
  exercice: {
    exercice_id: string;
    code: string;
    date_debut: string;
    date_fin: string;
    statut: string;
  };
  /** Exercice qui commence le lendemain ; a_creer : il sera créé par la clôture. */
  exercice_suivant: { exercice_id: string | null; code: string; a_creer: boolean } | null;
  comptes: {
    nb_ecritures: number;
    total_debit: number;
    total_credit: number;
    produits: number;
    charges: number;
    resultat: number;
  };
  blocages: { code: string; severite: "warning" | "error"; nombre: number; message: string }[];
  peut_cloturer: boolean;
  /** Faux pour un exercice rouvert : le refermer ne change pas l'exercice en cours (0150). */
  activation_suivant_possible?: boolean;
};

/** exercice_id null : exercice à créer. */
export type EditingExercice = {
  exercice_id: string | null;
  code: string;
  date_debut: string;
  date_fin: string;
};

const JOUR = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Exercice proposé à la création : 12 mois à partir du lendemain du dernier exercice. */
export function prochainExercice(exercices: ReadonlyArray<{ date_fin: string }>): EditingExercice {
  const derniere = exercices
    .map((e) => e.date_fin)
    .sort()
    .at(-1);
  if (!derniere) return { exercice_id: null, code: "", date_debut: "", date_fin: "" };
  const debut = new Date(Date.parse(derniere) + JOUR);
  const fin = new Date(debut);
  fin.setUTCFullYear(fin.getUTCFullYear() + 1);
  fin.setTime(fin.getTime() - JOUR);
  const [a, b] = [debut.getUTCFullYear(), fin.getUTCFullYear()];
  return {
    exercice_id: null,
    code: a === b ? String(a) : `${a}-${b}`,
    date_debut: iso(debut),
    date_fin: iso(fin),
  };
}
