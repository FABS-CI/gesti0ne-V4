// Non-régression de l'audit du 28/12/2026 (erreurs de logique).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { presetRange } from "@/lib/fec-helpers";
import {
  DgiResultatInconnu,
  erreurHttpDgi,
  erreurReseauDgi,
} from "@/lib/fne/dgi-sign-rules";
import { friendlyError } from "@/lib/friendly-error";

const lire = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");

describe("FNE : pas de double certification", () => {
  it("un refus 4xx est certain, un 5xx / 408 / 409 ne l'est pas", () => {
    for (const s of [400, 401, 422, 429])
      expect(erreurHttpDgi(s, "x")).not.toBeInstanceOf(DgiResultatInconnu);
    for (const s of [408, 409, 500, 502, 504])
      expect(erreurHttpDgi(s, "x")).toBeInstanceOf(DgiResultatInconnu);
  });

  it("une coupure réseau est incertaine, sauf connexion jamais établie", () => {
    expect(erreurReseauDgi(new Error("fetch failed"))).toBeInstanceOf(DgiResultatInconnu);
    const jamais = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    expect(erreurReseauDgi(jamais)).not.toBeInstanceOf(DgiResultatInconnu);
  });

  it("le message affiché demande de vérifier le portail", () => {
    expect(friendlyError(new DgiResultatInconnu("x"))).toMatch(/portail FNE/);
  });

  it("le verrou n'est libéré que si le résultat est connu", () => {
    const s = lire("src/lib/fne.functions.ts");
    expect(s.match(/if \(!inconnu\) await releaseLock\(\);/g)).toHaveLength(2);
  });
});

describe("FEC : exercice d'août à juillet", () => {
  const ex = (d: number) => ({ date_debut: `${d}-08-01`, date_fin: `${d + 1}-07-31` });
  it("reprend l'exercice consulté et celui d'avant", () => {
    const tous = [ex(2026), ex(2025), ex(2024)];
    expect(presetRange("annee", tous[0], tous)).toEqual({ defaultFrom: "2026-08-01", defaultTo: "2027-07-31" });
    expect(presetRange("annee_prec", tous[0], tous)).toEqual({ defaultFrom: "2025-08-01", defaultTo: "2026-07-31" });
  });
  it("sans exercice enregistré, ne revient jamais à l'année civile", () => {
    const r = presetRange("annee");
    expect(r.defaultFrom).toMatch(/-08-01$/);
    expect(r.defaultTo).toMatch(/-07-31$/);
  });
});

describe("lectures et filtres", () => {
  it("journal et grand livre lisent tout, avec un tri stable", () => {
    const journal = lire("src/hooks/use-comptabilite-ecritures.ts");
    expect(journal).toMatch(/fetchAllPages\(/);
    expect(journal).not.toMatch(/\.limit\(/);
    expect(lire("src/lib/compta-api.ts")).toMatch(/order\("ligne_id"\)\.range/);
  });
  it("les listes ne modifient plus l'état des filtres", () => {
    expect(lire("src/components/crud/ResourceManager.tsx")).not.toMatch(/_clientIds|_commandeIds/);
  });
  it("les totaux de factures excluent les annulées", () => {
    expect(lire("src/lib/factures-api.ts")).toMatch(/comptees\.reduce/);
    expect(lire("src/routes/_authenticated/exercices.rapport.tsx")).toMatch(/factureCompteDansSolde/);
  });
});
