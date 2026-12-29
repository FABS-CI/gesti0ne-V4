import type { CellDef } from "jspdf-autotable";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatDocumentReference, formatDocumentReferencesInText } from "@/lib/document-reference";

/**
 * Filet commun à tous les exports (PDF de liste, Excel, CSV) : aucune valeur
 * technique de la base ne sort telle quelle. Une cellule qui est une date
 * devient JJ/MM/AAAA (ou JJ/MM/AAAA HH:mm), une cellule qui est une référence
 * de document devient |CODE|AA|NUMÉRO. Tout le reste est rendu inchangé.
 */
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORODATAGE_ISO =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/;

export function normaliserTexteExport(v: string): string {
  const t = v.trim();
  if (DATE_ISO.test(t)) return formatDate(t);
  if (HORODATAGE_ISO.test(t)) return formatDateTime(t);
  const ref = formatDocumentReference(t);
  return ref.startsWith("|") ? ref : formatDocumentReferencesInText(v);
}

export function normaliserCelluleExport<T>(v: T): T {
  if (typeof v === "string") return normaliserTexteExport(v) as T;
  if (v && typeof v === "object" && !Array.isArray(v) && typeof (v as CellDef).content === "string") {
    return { ...(v as CellDef), content: normaliserTexteExport((v as CellDef).content as string) } as T;
  }
  return v;
}

export function normaliserLignesExport<T>(rows: T[][]): T[][] {
  return rows.map((r) => r.map((c) => normaliserCelluleExport(c)));
}

/** Lignes d'objets (export par module) : mêmes règles, clés inchangées. */
export function normaliserObjetsExport(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, normaliserCelluleExport(v)])),
  );
}
