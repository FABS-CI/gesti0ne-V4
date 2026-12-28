import { supabase } from "@/integrations/supabase/client";

export type PaieParametre = {
  parametre_id: string;
  code: string;
  libelle: string;
  valeur: number;
  unite: string;
  categorie: string;
  actif: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
};

export type PaieRubrique = {
  rubrique_id: string;
  code: string;
  libelle: string;
  type: "gain" | "retenue" | "patronale";
  mode_calcul: "fixe" | "pourcentage" | "formule";
  base: "salaire_base" | "salaire_brut" | "salaire_imposable";
  taux: number;
  montant_fixe: number;
  soumis_cnps: boolean;
  soumis_its: boolean;
  soumis_igr: boolean;
  ordre: number;
  actif: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
};

export async function listRubriques(): Promise<PaieRubrique[]> {
  const { data, error } = await supabase
    .from("paie_rubriques")
    .select("*")
    .order("ordre", { ascending: true });
  if (error) throw error;
  return (data ?? []) as PaieRubrique[];
}

