import { describe, expect, it } from "vitest";
import {
  ECHEANCE_OPTIONS,
  ajouterJours,
  aujourdhuiIso,
  creanceFacture,
  factureCorrespondEcheance,
  joursRetard,
  resumeCreances,
  situationEcheance,
  type EcheanceFiltre,
  type FactureEcheance,
} from "./echeances";

const AUJ = "2026-12-17";
const f = (p: Partial<FactureEcheance> & { e?: string | null }): FactureEcheance => ({
  statut: "impayee",
  date_echeance: p.e === undefined ? AUJ : p.e,
  montant_total: 100_000,
  montant_paye: 0,
  montant_retours: 0,
  ...p,
});
const filtres = (x: FactureEcheance) =>
  ECHEANCE_OPTIONS.map((o) => o.value).filter((v) => v !== "toutes" && v !== "perso" && factureCorrespondEcheance(x, v, AUJ));

describe("suivi des échéances", () => {
  it("1. facture impayée, échéance dépassée : en retard pour tout son montant", () => {
    const x = f({ e: "2026-12-05" });
    expect(joursRetard(x, AUJ)).toBe(12);
    expect(situationEcheance(x, AUJ)).toEqual({ ton: "retard", libelle: "En retard de 12 jours" });
    expect(filtres(x)).toEqual(["retard", "risque"]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ reste: 100_000, enRetard: 100_000, retard1a30: 100_000, a7: 0, nonEchues: 0 });
  });

  it("2. facture partiellement payée, échéance dépassée : seul le reste dû est en retard", () => {
    const x = f({ statut: "partielle", e: "2026-11-12", montant_paye: 60_000 });
    expect(situationEcheance(x, AUJ).libelle).toBe("En retard de 35 jours");
    expect(filtres(x)).toEqual(["retard", "retard30", "risque"]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ reste: 40_000, enRetard: 40_000, retard31a60: 40_000 });
  });

  it("3. facture impayée, échéance dans 7 jours", () => {
    const x = f({ e: ajouterJours(AUJ, 7) });
    expect(situationEcheance(x, AUJ)).toEqual({ ton: "j7", libelle: "Dans 7 jours" });
    expect(filtres(x)).toEqual(["j7", "j15", "j30", "futures", "risque"]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ enRetard: 0, a7: 100_000, a30: 100_000, nonEchues: 100_000 });
  });

  it("4. échéance aujourd'hui : exigible, pas encore en retard", () => {
    const x = f({});
    expect(joursRetard(x, AUJ)).toBe(0);
    expect(situationEcheance(x, AUJ).libelle).toBe("Échéance aujourd'hui");
    expect(filtres(x)).toEqual(["aujourdhui", "j7", "j15", "j30", "risque"]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ enRetard: 0, a7: 100_000, nonEchues: 100_000 });
  });

  it("5. facture soldée, échéance dépassée : ni en retard ni dans les créances", () => {
    const x = f({ statut: "payee", e: "2026-10-02", montant_paye: 100_000 });
    expect(situationEcheance(x, AUJ)).toEqual({ ton: "neutre", libelle: "Soldée" });
    expect(filtres(x)).toEqual([]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ reste: 0, enRetard: 0 });
  });

  it("6. facture annulée : exclue des créances et des filtres", () => {
    const x = f({ statut: "annulee", e: "2026-10-02" });
    expect(creanceFacture(x)).toBe(0);
    expect(situationEcheance(x, AUJ).ton).toBe("neutre");
    expect(filtres(x)).toEqual([]);
    expect(resumeCreances([x], AUJ).reste).toBe(0);
  });

  it("7. retour partiel : le retour validé réduit la créance (|FC|26|114 : 5 997 100)", () => {
    const x = f({ statut: "partielle", e: "2027-01-02", montant_total: 15_143_800, montant_paye: 7_111_100, montant_retours: 2_035_600 });
    expect(creanceFacture(x)).toBe(5_997_100);
    expect(situationEcheance(x, AUJ)).toEqual({ ton: "future", libelle: "Dans 16 jours" });
    expect(joursRetard(x, "2027-01-02")).toBe(0);
    expect(joursRetard(x, "2027-01-03")).toBe(1);
    expect(resumeCreances([x], "2027-01-03").enRetard).toBe(5_997_100);
    // Retour couvrant tout le reste (|FC|26|106) : plus de créance, même échue.
    const couverte = f({ statut: "partielle", e: "2026-12-16", montant_total: 2_509_000, montant_paye: 2_470_000, montant_retours: 39_000 });
    expect(filtres(couverte)).toEqual([]);
    expect(resumeCreances([couverte], AUJ).enRetard).toBe(0);
  });

  it("8. avoir : jamais compté comme créance", () => {
    const x = f({ statut: "avoir", e: "2026-10-02", montant_total: 150_000 });
    expect(creanceFacture(x)).toBe(0);
    expect(filtres(x)).toEqual([]);
    expect(resumeCreances([x], AUJ)).toMatchObject({ reste: 0, enRetard: 0, nonEchues: 0 });
  });

  it("tranches d'ancienneté et total cohérents", () => {
    const xs = [
      f({ e: ajouterJours(AUJ, -30), montant_total: 1 }),
      f({ e: ajouterJours(AUJ, -31), montant_total: 10 }),
      f({ e: ajouterJours(AUJ, -61), montant_total: 100 }),
      f({ e: ajouterJours(AUJ, -91), montant_total: 1000 }),
      f({ e: ajouterJours(AUJ, 31), montant_total: 10_000 }),
      f({ e: null, montant_total: 100_000 }),
    ];
    const r = resumeCreances(xs, AUJ);
    expect(r).toMatchObject({ retard1a30: 1, retard31a60: 10, retard61a90: 100, retardPlus90: 1000, nonEchues: 110_000, a30: 0 });
    expect(r.enRetard + r.nonEchues).toBe(r.reste);
    const plus = (v: EcheanceFiltre) => xs.filter((x) => factureCorrespondEcheance(x, v, AUJ)).length;
    expect([plus("retard30"), plus("retard60"), plus("retard90")]).toEqual([3, 2, 1]);
  });

  it("période personnalisée et date réelle du système", () => {
    const x = f({ e: "2027-01-02" });
    expect(factureCorrespondEcheance(x, "perso", AUJ, { du: "2027-01-01", au: "2027-01-31" })).toBe(true);
    expect(factureCorrespondEcheance(x, "perso", AUJ, { du: "2027-01-03" })).toBe(false);
    expect(aujourdhuiIso(new Date("2027-01-02T23:30:00Z"))).toBe("2027-01-02");
  });
});
