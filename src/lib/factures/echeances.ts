// Suivi des échéances : règles pures (sans accès base), partagées par la liste des
// factures, ses indicateurs, ses filtres et le rapport « État des factures et suivi
// des échéances ». Une créance = reste net des retours validés (resteFacture) d'une
// facture ni annulée ni avoir. Aucune donnée n'est modifiée.
import { resteFacture } from "@/lib/facture-statut";
import { factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";
import { todayInTimezone, ymdToIso } from "@/lib/rapports-periode";

export type FactureEcheance = {
  statut: string;
  date_echeance?: string | null;
  montant_total?: unknown;
  montant_paye?: unknown;
  montant_retours?: unknown;
};

export type EcheanceFiltre =
  | "toutes"
  | "risque"
  | "retard"
  | "aujourdhui"
  | "j7"
  | "j15"
  | "j30"
  | "futures"
  | "retard30"
  | "retard60"
  | "retard90"
  | "perso";

export const ECHEANCE_OPTIONS: { value: EcheanceFiltre; label: string }[] = [
  { value: "toutes", label: "Toutes les échéances" },
  { value: "retard", label: "En retard" },
  { value: "aujourdhui", label: "Échéance aujourd'hui" },
  { value: "j7", label: "Échéance dans les 7 jours" },
  { value: "j15", label: "Échéance dans les 15 jours" },
  { value: "j30", label: "Échéance dans les 30 jours" },
  { value: "futures", label: "Échéances futures" },
  { value: "retard30", label: "Dépassées de plus de 30 jours" },
  { value: "retard60", label: "Dépassées de plus de 60 jours" },
  { value: "retard90", label: "Dépassées de plus de 90 jours" },
  { value: "risque", label: "À risque (en retard ou sous 7 jours)" },
  { value: "perso", label: "Personnaliser une période" },
];

export const ECHEANCE_LABEL: Record<EcheanceFiltre, string> = Object.fromEntries(
  ECHEANCE_OPTIONS.map((o) => [o.value, o.label]),
) as Record<EcheanceFiltre, string>;

/** Date du jour réelle (calendrier d'Abidjan), au format AAAA-MM-JJ. */
export function aujourdhuiIso(now: Date = new Date()): string {
  return ymdToIso(todayInTimezone(now));
}

const jourUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function ajouterJours(iso: string, n: number): string {
  return new Date(jourUtc(iso) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Nombre de jours de `de` à `a` (positif si `a` est après `de`). */
export function joursEntre(de: string, a: string): number {
  return Math.round((jourUtc(a) - jourUtc(de)) / 86_400_000);
}

/** Créance d'une facture : 0 si annulée, avoir ou soldée ; sinon son reste net des retours validés. */
export function creanceFacture(f: FactureEcheance): number {
  return factureCompteDansSolde(f.statut) ? resteFacture(f) : 0;
}

/** Jours de retard d'une créance (0 si soldée, annulée, sans échéance ou non échue). */
export function joursRetard(f: FactureEcheance, today: string): number {
  if (!f.date_echeance || creanceFacture(f) <= 0) return 0;
  return Math.max(0, joursEntre(f.date_echeance.slice(0, 10), today));
}

export type BornesEcheance = { gte?: string; lte?: string; lt?: string; gt?: string };

/**
 * Bornes de date d'échéance d'un filtre (null = aucun filtre). Source unique : la requête
 * en base et le contrôle en mémoire (`factureCorrespondEcheance`) utilisent ces bornes.
 * Tout filtre actif ne retient que les factures ayant encore un reste à payer.
 */
export function bornesEcheance(
  filtre: EcheanceFiltre,
  today: string,
  perso: { du?: string; au?: string } = {},
): BornesEcheance | null {
  switch (filtre) {
    case "toutes":
      return null;
    case "retard":
      return { lt: today };
    case "aujourdhui":
      return { gte: today, lte: today };
    case "j7":
      return { gte: today, lte: ajouterJours(today, 7) };
    case "j15":
      return { gte: today, lte: ajouterJours(today, 15) };
    case "j30":
      return { gte: today, lte: ajouterJours(today, 30) };
    case "futures":
      return { gt: today };
    case "retard30":
      return { lt: ajouterJours(today, -30) };
    case "retard60":
      return { lt: ajouterJours(today, -60) };
    case "retard90":
      return { lt: ajouterJours(today, -90) };
    case "risque":
      return { lte: ajouterJours(today, 7) };
    case "perso": {
      const b: BornesEcheance = {};
      if (perso.du) b.gte = perso.du;
      if (perso.au) b.lte = perso.au;
      return b;
    }
  }
}

export function factureCorrespondEcheance(
  f: FactureEcheance,
  filtre: EcheanceFiltre,
  today: string,
  perso: { du?: string; au?: string } = {},
): boolean {
  const b = bornesEcheance(filtre, today, perso);
  if (!b) return true;
  if (creanceFacture(f) <= 0 || !f.date_echeance) return false;
  const e = f.date_echeance.slice(0, 10);
  if (b.gte && e < b.gte) return false;
  if (b.lte && e > b.lte) return false;
  if (b.lt && e >= b.lt) return false;
  if (b.gt && e <= b.gt) return false;
  return true;
}

export type TonEcheance = "retard" | "j7" | "j15" | "future" | "neutre";

/** Couleur et libellé de délai de la colonne Échéance. */
export function situationEcheance(f: FactureEcheance, today: string): { ton: TonEcheance; libelle: string } {
  if (creanceFacture(f) <= 0) {
    return { ton: "neutre", libelle: factureCompteDansSolde(f.statut) ? "Soldée" : "" };
  }
  if (!f.date_echeance) return { ton: "neutre", libelle: "" };
  const j = joursEntre(today, f.date_echeance.slice(0, 10));
  if (j < 0) return { ton: "retard", libelle: `En retard de ${-j} jour${-j > 1 ? "s" : ""}` };
  if (j === 0) return { ton: "j7", libelle: "Échéance aujourd'hui" };
  const libelle = `Dans ${j} jour${j > 1 ? "s" : ""}`;
  return { ton: j <= 7 ? "j7" : j <= 15 ? "j15" : "future", libelle };
}

export type ResumeCreances = {
  /** Reste à encaisser : somme des créances. */
  reste: number;
  enRetard: number;
  /** Créances dont l'échéance tombe d'aujourd'hui à dans 7 jours (inclus). */
  a7: number;
  /** Créances dont l'échéance tombe d'aujourd'hui à dans 30 jours (inclus). */
  a30: number;
  retard1a30: number;
  retard31a60: number;
  retard61a90: number;
  retardPlus90: number;
  /** Créances non encore échues (échéance aujourd'hui ou plus tard, ou non renseignée). */
  nonEchues: number;
};

export function resumeCreances(factures: FactureEcheance[], today: string): ResumeCreances {
  const r: ResumeCreances = {
    reste: 0, enRetard: 0, a7: 0, a30: 0,
    retard1a30: 0, retard31a60: 0, retard61a90: 0, retardPlus90: 0, nonEchues: 0,
  };
  for (const f of factures) {
    const c = creanceFacture(f);
    if (c <= 0) continue;
    r.reste += c;
    const jr = joursRetard(f, today);
    if (jr > 0) {
      r.enRetard += c;
      if (jr <= 30) r.retard1a30 += c;
      else if (jr <= 60) r.retard31a60 += c;
      else if (jr <= 90) r.retard61a90 += c;
      else r.retardPlus90 += c;
      continue;
    }
    r.nonEchues += c;
    if (factureCorrespondEcheance(f, "j7", today)) r.a7 += c;
    if (factureCorrespondEcheance(f, "j30", today)) r.a30 += c;
  }
  return r;
}
