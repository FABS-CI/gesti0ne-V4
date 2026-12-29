import { format as dateFnsFormat } from "date-fns";

export function formatFCFA(amount: number | null | undefined, withSuffix = true): string {
  if (amount == null || isNaN(Number(amount))) return "—";
  const n = Math.round(Number(amount));
  // Formatage manuel pour garantir l'espace comme séparateur des milliers
  // et éviter les comportements imprévisibles de toLocaleString selon l'env.
  const formatted = n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return withSuffix ? `${formatted} FCFA` : formatted;
}

export function formatFCFACompact(amount: number | null | undefined): string {
  if (amount == null || isNaN(Number(amount))) return "—";
  const n = Number(amount);
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")} M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(0)} K`;
  return String(n);
}

/**
 * STANDARD OFFICIEL FABS-CI — source unique des dates affichées, imprimées et exportées :
 * date JJ/MM/AAAA, date et heure JJ/MM/AAAA HH:mm, heure HH:mm.
 * Affichage uniquement : la valeur enregistrée n'est jamais modifiée.
 */
const DATE_SEULE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00:00(?:\.0+)?(?:Z|\+00(?::?00)?)?)?$/;

/** Une date sans heure (2026-12-17) est lue telle quelle : aucun décalage de fuseau possible. */
function partiesDateSeule(date: string | Date | null | undefined): [string, string, string] | null {
  if (typeof date !== "string") return null;
  const m = DATE_SEULE.exec(date.trim());
  return m ? [m[1]!, m[2]!, m[3]!] : null;
}

function versDate(date: string | Date): Date {
  return typeof date === "string" ? new Date(date) : date;
}

/** JJ/MM/AAAA. */
export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const seule = partiesDateSeule(date);
  if (seule) return `${seule[2]}/${seule[1]}/${seule[0]}`;
  const d = versDate(date);
  if (isNaN(d.getTime())) return String(date);
  return dateFnsFormat(d, "dd/MM/yyyy");
}

/** JJ/MM/AAAA HH:mm (JJ/MM/AAAA seul quand la valeur ne porte pas d'heure). */
export function formatDateTime(date: string | Date | null | undefined): string {
  if (!date) return "—";
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return formatDate(date);
  const d = versDate(date);
  if (isNaN(d.getTime())) return String(date);
  return dateFnsFormat(d, "dd/MM/yyyy HH:mm");
}

const NNBSP = "\u00a0";

/** Nombre au format français, séparateur des milliers = espace. */
export function formatNumber(n: number | null | undefined, digits = 0): string {
  if (n == null || isNaN(Number(n))) return "—";
  const fixed = Number(n).toFixed(digits);
  const [int, dec] = fixed.split(".");
  const neg = int.startsWith("-");
  const body = (neg ? int.slice(1) : int).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${neg ? "-" : ""}${body}${dec ? "," + dec : ""}`;
}

/** Pourcentage « 12,5 % » (n déjà exprimé en %). */
export function formatPercent(n: number | null | undefined, digits = 1): string {
  if (n == null || isNaN(Number(n))) return "—";
  const s = formatNumber(n, digits).replace(/,0+$/, "");
  return `${s}${NNBSP}%`;
}

const MOIS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];

/** « 8 octobre 2026 ». */
export function formatDateLong(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return String(date);
  return `${d.getDate()} ${MOIS[d.getMonth()]} ${d.getFullYear()}`;
}

/** « il y a 3 jours » — réservé aux notifications. */
export function formatRelative(date: string | Date | null | undefined, now: Date = new Date()): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return String(date);
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 60) return "à l'instant";
  const m = Math.round(s / 60); if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `il y a ${h} h`;
  const j = Math.round(h / 24); if (j < 30) return `il y a ${j} jour${j > 1 ? "s" : ""}`;
  return formatDate(d);
}

/** HH:mm. */
export function formatTime(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return String(date);
  return dateFnsFormat(d, "HH:mm");
}

/** « 08/10 » (axes de graphiques). */
export function formatDayMonth(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return String(date);
  return dateFnsFormat(d, "dd/MM");
}

/** Téléphone ivoirien au format +225 07 59 69 98 11 ; toute autre saisie est rendue telle quelle. */
export function formatTelephone(tel: string | null | undefined): string {
  const brut = String(tel ?? "").trim();
  if (!brut) return "—";
  const chiffres = brut.replace(/\D/g, "").replace(/^00/, "");
  const local = chiffres.length === 13 && chiffres.startsWith("225") ? chiffres.slice(3) : chiffres;
  if (local.length !== 10) return brut;
  return `+225 ${local.match(/\d{2}/g)!.join(" ")}`;
}
