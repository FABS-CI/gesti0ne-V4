import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// L'API Supabase renvoie au plus 1 000 lignes par lecture, quelle que soit la borne demandée :
// .limit(5000) ou .range(0, 9999) rendent silencieusement 1 000 lignes. Des rapports, l'export
// FEC, la paie, la logistique et le stock additionnaient ainsi des données tronquées
// (audit du 02/12/2026, A10). Une lecture qui doit tout ramener passe par fetchAllPages.

function fichiers(dir: string): string[] {
  const out: string[] = [];
  for (const nom of readdirSync(dir)) {
    const p = join(dir, nom);
    if (statSync(p).isDirectory()) {
      if (["__tests__", "integrations"].includes(nom) || p.replace(/\\/g, "/") === "src/components/ui") continue;
      out.push(...fichiers(p));
    } else if (/\.(ts|tsx)$/.test(nom) && !/\.test\.tsx?$/.test(nom)) out.push(p.replace(/\\/g, "/"));
  }
  return out;
}

// Bornes > 1 000 encore tolérées : listes d'identifiants servant de filtre .in(...) d'une
// recherche avancée (au-delà, l'URL serait de toute façon trop longue) et statistiques admin.
const TOLERES = new Set([
  "src/lib/factures-api.ts",
  "src/lib/achats-api.ts",
  "src/components/crud/ResourceManager.tsx",
  "src/routes/_authenticated/admin.web-vitals.tsx",
]);

describe("lectures Supabase : aucune borne au-dessus du plafond de 1 000 lignes", () => {
  const tous = fichiers("src");

  it("pas de .limit(N) ni de .range(0, N) avec N > 1 000 (hors recherches tolérées)", () => {
    const fautes: string[] = [];
    for (const f of tous) {
      if (TOLERES.has(f)) continue;
      // Commentaires retirés (fin de ligne seulement : les numéros de ligne restent justes).
      const s = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
      for (const m of s.matchAll(/\.limit\((\d+)\)|\.range\(0,\s*(\d+)\)/g)) {
        const n = Number(m[1] ?? m[2]);
        if (n > 1000) fautes.push(`${f}:${s.slice(0, m.index).split("\n").length} ${m[0]}`);
      }
    }
    expect(fautes).toEqual([]);
  });

  // Écrans qui additionnent ou exportent tout : ils doivent lire par pages.
  const PAR_PAGES = [
    "src/lib/rapports-index-defs.ts",
    "src/hooks/use-fec-ecritures.ts",
    "src/hooks/use-etat-compte-clients.ts",
    "src/hooks/use-clients-debiteurs.ts",
    "src/routes/_authenticated/rapports-logistique.tsx",
    "src/routes/_authenticated/logistics-costs.tsx",
    "src/routes/_authenticated/stock.index.tsx",
    "src/routes/_authenticated/depots.tsx",
    "src/routes/_authenticated/paie-exports.tsx",
    "src/routes/_authenticated/paie-rapports.tsx",
    "src/routes/_authenticated/tournees.nouvelle.tsx",
    "src/lib/export-api.ts",
    "src/lib/depots-api.ts",
    "src/lib/notifications-api.ts",
    "src/lib/achats-api.ts",
    "src/lib/colisage-api.ts",
    "src/lib/factures-api.ts",
    "src/lib/paiements-api.ts",
    "src/lib/paiements-validation.ts",
    "src/lib/retours-api.ts",
    "src/lib/facture-reste.ts",
    "src/lib/crm-api.ts",
    "src/lib/rapports-api.ts",
  ];
  for (const f of PAR_PAGES) {
    it(`${f} lit par pages (fetchAllPages, tri stable)`, () => {
      const s = readFileSync(f, "utf8");
      expect(s).toMatch(/fetchAllPages(<[^>]+>)?\(/);
      expect(s).toMatch(/\.order\(/);
    });
  }

  it("les 16 rapports de la page Rapports lisent tous par pages", () => {
    const s = readFileSync("src/lib/rapports-index-defs.ts", "utf8");
    const fetchers = s.split("fetcher: async").slice(1);
    expect(fetchers).toHaveLength(16);
    // Chaque fetcher lit par fetchAllPages (directement ou via les aides loadDepotNames…).
    const sansPages = fetchers.filter((b) => {
      const corps = b.slice(0, b.indexOf("summary:"));
      return /\.from\(/.test(corps) && !/fetchAllPages\(/.test(corps);
    });
    expect(sansPages).toEqual([]);
    expect(s).not.toMatch(/const \{ data, error \} = await q;/);
  });
});
