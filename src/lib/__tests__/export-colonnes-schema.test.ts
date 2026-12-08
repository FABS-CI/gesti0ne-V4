import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { EXPORT_ENTITIES } from "@/lib/export-api";

// Une colonne absente de la table fait échouer tout l'export (PostgREST refuse la requête).
// Cas réel : l'export Fournisseurs demandait « nom » alors que la colonne est « raison_sociale ».
const types = readFileSync("src/integrations/supabase/types.ts", "utf8").replace(/\r\n/g, "\n");

function colonnesDe(table: string): Set<string> {
  const debut = types.indexOf(`\n      ${table}: {\n        Row: {\n`);
  if (debut < 0) throw new Error(`table ${table} absente des types Supabase`);
  const fin = types.indexOf("\n        }", debut + 1);
  const row = types.slice(debut, fin);
  return new Set([...row.matchAll(/^ {10}(\w+)\??:/gm)].map((m) => m[1]));
}

describe("exports : colonnes présentes dans le schéma", () => {
  for (const e of EXPORT_ENTITIES) {
    it(`${e.label} (${e.table})`, () => {
      const cols = colonnesDe(e.table);
      const demandees = [...e.columns, ...(e.orderBy ? [e.orderBy] : [])];
      expect(demandees.filter((c) => !cols.has(c))).toEqual([]);
    });
  }
});
