import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import type { EcritureFec } from "@/lib/fec-helpers";

export function useFecEcritures(dateFrom: string, dateTo: string, enabled: boolean) {
  return useQuery({
    queryKey: ["fec-ecritures", dateFrom, dateTo],
    enabled,
    queryFn: async (): Promise<EcritureFec[]> => {
      // Export légal : toutes les écritures de la période, page par page (plafond de 1 000 lignes).
      const data = await fetchAllPages((from, to) =>
        supabase
          .from("ecritures_comptables")
          .select(
            "ecriture_id, reference, date_ecriture, journal, libelle, lettrage, ecriture_lignes(compte, compte_libelle, debit, credit)",
          )
          .gte("date_ecriture", dateFrom)
          .lte("date_ecriture", dateTo)
          .order("date_ecriture", { ascending: true })
          .order("ecriture_id")
          .range(from, to),
      );
      return data as EcritureFec[];
    },
  });
}
