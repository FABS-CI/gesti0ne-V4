/**
 * Référence métier affichée de tous les documents de l'ERP : |TYPE|AA|NUMÉRO NET.
 * Affichage uniquement — la référence stockée (ex. FAC-2026-00051) reste la
 * valeur technique (QR, certification, codes-barres, liens, fichiers, recherche).
 * Les préfixes absents de TYPE_MAP sont affichés tels quels (BUL, INV, SPC…).
 */
const TYPE_MAP: Record<string, string> = {
  FAC: "FC",
  FC: "FC",
  PRO: "PFMA",
  PF: "PFMA",
  PFMA: "PFMA",
  CMD: "BC",
  BC: "BC",
  BL: "BL",
  PAI: "PAI",
  REC: "REC",
  PMT: "PAI",
};

/** Bons de retour : RET-AAMMJJ-NNN → |RET|AA|N. */
const RET_RE = /^RET-(\d{2})\d{4}-0*(\d+)$/i;

/** Tournées : TRN-AAAAMMJJ-NNNN → |TRN|AA|NNNN. */
const TRN_RE = /^TRN-\d{2}(\d{2})\d{4}-0*(\d+)$/i;

/** Colisage : CL-AAAA-N-CXXX → |CL|AA|N-CXXX. */
const COLIS_RE = /^CL-(\d{4})-0*(\d+)-(C\d+)$/i;

/** Cartons de livraison : BL-AAAA-NNNNN-CXXX(-hash) → |BL|AA|N-CX. */
const CARTON_BL_RE = /^BL-(\d{4})-0*(\d+)-(C\d+)(?:-[0-9a-f]+)?$/i;

const COMPOSED_RE = /^(CP)-([A-Z]{2,5})-(\d{2}|\d{4})-0*(\d+)$/i;
const RE = /^([A-Z]{2,5})-(\d{2}|\d{4})-0*(\d+)$/i;

export function formatDocumentReference(ref: string | null | undefined): string {
  const raw = (ref ?? "").trim();
  const r = RET_RE.exec(raw);
  if (r) return `|RET|${r[1]}|${parseInt(r[2], 10)}`;
  const t = TRN_RE.exec(raw);
  if (t) return `|TRN|${t[1]}|${parseInt(t[2], 10)}`;
  const c = COLIS_RE.exec(raw);
  if (c) return `|CL|${c[1].slice(-2)}|${parseInt(c[2], 10)}-C${parseInt(c[3].slice(1), 10)}`;
  const cb = CARTON_BL_RE.exec(raw);
  if (cb) return `|BL|${cb[1].slice(-2)}|${parseInt(cb[2], 10)}-C${parseInt(cb[3].slice(1), 10)}`;
  const composed = COMPOSED_RE.exec(raw);
  if (composed) {
    const prefix = composed[1].toUpperCase();
    const type = TYPE_MAP[composed[2].toUpperCase()] ?? composed[2].toUpperCase();
    return `|${prefix}-${type}|${composed[3].slice(-2)}|${parseInt(composed[4], 10)}`;
  }
  const m = RE.exec(raw);
  if (!m) return raw;
  const type = TYPE_MAP[m[1].toUpperCase()] ?? m[1].toUpperCase();
  const yy = m[2].slice(-2);
  const num = String(parseInt(m[3], 10));
  return `|${type}|${yy}|${num}`;
}

const REFERENCES_DANS_TEXTE =
  /\bRET-\d{6}-\d{3}\b|\bTRN-\d{8}-\d{4}\b|\bCL-\d{4}-\d+-C\d+\b|\bBL-\d{4}-\d+-C\d+(?:-[0-9a-f]+)?\b|\bCP-[A-Z]{2,5}-(?:\d{2}|\d{4})-\d{3,5}\b|\b[A-Z]{2,5}-(?:\d{2}|\d{4})-\d{3,5}\b/gi;

/** Raccourcit les références visibles dans une phrase sans modifier les autres mots. */
export function formatDocumentReferencesInText(text: string): string {
  return text.replace(REFERENCES_DANS_TEXTE, (reference) => formatDocumentReference(reference));
}

/**
 * Référence raccourcie conservant le préfixe d'origine : FAC-2026-00056 → FAC-2026-56.
 * Affichage uniquement (libellé du relevé) — la référence stockée reste inchangée.
 */
export function shortenReference(ref: string | null | undefined): string {
  const raw = (ref ?? "").trim();
  const m = RE.exec(raw);
  if (!m) return raw;
  return `${m[1].toUpperCase()}-${m[2]}-${String(parseInt(m[3], 10))}`;
}

/** Convertit une saisie |FC|26|51 en motif de recherche sur la référence stockée. */
export function toStoredReferencePattern(input: string): string | null {
  const m = /^\|?([A-Z]+(?:-[A-Z]+)?)\|(\d{2})\|(\d+)$/i.exec(input.trim());
  if (!m) return null;
  const back: Record<string, string> = { FC: "FAC", "CP-FC": "CP-FAC", PFMA: "PRO", BC: "CMD", BL: "BL", PAI: "PAI", REC: "REC" };
  const code = m[1].toUpperCase();
  if (code === "RET" || code === "TRN") return null;
  const t = back[code] ?? code;
  return `${t}-20${m[2]}-${m[3].padStart(5, "0")}`;
}
