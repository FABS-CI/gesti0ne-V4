import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import { useExerciceConsulteId } from "@/contexts/ExerciceContext";

/**
 * Retourne l'ensemble des IDs (clients ou fournisseurs) « actifs » sur
 * l'exercice consulté : ceux qui ont un mouvement (facture/achat) OU un
 * report à-nouveau non nul sur cet exercice.
 */
export function useActifsExerciceIds(
  type: "client" | "fournisseur",
  enabled: boolean,
): { ids: Set<string> | null; isLoading: boolean } {
  const exerciceId = useExerciceConsulteId();
  const { data, isLoading } = useQuery({
    queryKey: ["actifs-exercice", type, exerciceId],
    enabled: enabled && !!exerciceId,
    queryFn: async () => {
      const ids = new Set<string>();
      if (!exerciceId) return ids;
      // Lecture par pages : au-delà de 1 000 lignes, des clients actifs disparaissaient de la liste.
      if (type === "client") {
        const lire = (table: "factures" | "commandes" | "bons_livraison" | "retours" | "bons_retour" | "soldes_ouverture_clients", cle: string) =>
          fetchAllPages<{ client_id: string | null }>((from, to) =>
            supabase
              .from(table as "factures")
              .select("client_id")
              .eq("exercice_id", exerciceId)
              .order(cle as "facture_id")
              .range(from, to),
          );
        const { data: ex, error } = await supabase
          .from("exercices")
          .select("date_debut, date_fin")
          .eq("exercice_id", exerciceId)
          .maybeSingle();
        if (error) throw error;
        const listes = await Promise.all([
          lire("factures", "facture_id"),
          lire("commandes", "commande_id"),
          lire("bons_livraison", "bl_id"),
          lire("retours", "retour_id"),
          lire("bons_retour", "bon_retour_id"),
          lire("soldes_ouverture_clients", "id"),
          // Les proformas n'ont pas de colonne exercice_id : filtre par dates de l'exercice.
          ex?.date_debut && ex?.date_fin
            ? fetchAllPages<{ client_id: string | null }>((from, to) =>
                supabase
                  .from("proformas")
                  .select("client_id")
                  .gte("date_proforma", ex.date_debut!)
                  .lte("date_proforma", ex.date_fin!)
                  .order("proforma_id")
                  .range(from, to),
              )
            : Promise.resolve([]),
        ]);
        for (const r of listes.flat()) if (r.client_id) ids.add(r.client_id);
      } else {
        const listes = await Promise.all([
          fetchAllPages<{ fournisseur_id: string | null }>((from, to) =>
            supabase
              .from("achats")
              .select("fournisseur_id")
              .eq("exercice_id", exerciceId)
              .order("achat_id")
              .range(from, to),
          ),
          fetchAllPages<{ fournisseur_id: string | null }>((from, to) =>
            supabase
              .from("soldes_ouverture_fournisseurs")
              .select("fournisseur_id")
              .eq("exercice_id", exerciceId)
              .order("id")
              .range(from, to),
          ),
        ]);
        for (const r of listes.flat()) if (r.fournisseur_id) ids.add(r.fournisseur_id);
      }
      return ids;
    },
  });
  return { ids: enabled ? (data ?? null) : null, isLoading };
}
