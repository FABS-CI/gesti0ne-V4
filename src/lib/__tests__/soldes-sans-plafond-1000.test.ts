import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// A10 (audit du 02/12/2026) : l'API Supabase renvoie au plus 1 000 lignes par lecture.
// Les soldes « État de compte clients » et « Clients débiteurs » additionnent factures,
// affectations de paiement, retours et remboursements de TOUS les clients : au-delà de
// 1 000 lignes, les lignes manquantes faussaient les soldes sans aucun message.
// Règle : chaque lecture de ces tables passe par fetchAllPages, avec un tri stable
// (sinon deux pages peuvent se recouvrir ou sauter des lignes).
const FICHIERS = ["src/hooks/use-etat-compte-clients.ts", "src/hooks/use-clients-debiteurs.ts"];
const TABLES = [
  "factures",
  "payment_allocations",
  "retours",
  "remboursements_clients",
  "soldes_ouverture_clients",
  "factures_retours_valides",
];

describe("soldes clients : aucune lecture plafonnée à 1 000 lignes", () => {
  for (const fichier of FICHIERS) {
    const src = readFileSync(fichier, "utf8");
    for (const table of TABLES) {
      const lectures = [...src.matchAll(new RegExp(`\\.from\\("${table}"\\)`, "g"))];
      for (const m of lectures) {
        it(`${fichier} : ${table} lu par pages avec tri stable`, () => {
          const avant = src.slice(Math.max(0, m.index! - 160), m.index);
          expect(avant).toMatch(/fetchAllPages\(/);
          const apres = src.slice(m.index, m.index! + 600);
          const fin = apres.indexOf(".range(");
          expect(fin).toBeGreaterThan(0);
          expect(apres.slice(0, fin)).toMatch(/\.order\(/);
        });
      }
    }
  }
});
