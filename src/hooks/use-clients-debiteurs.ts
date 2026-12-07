import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { computeSoldeClient, factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";
import { resteFacture } from "@/lib/facture-statut";
import { fetchAllPages } from "@/lib/fetch-all-pages";

export type ClientDebiteur = {
  client_id: string;
  reference: string;
  nom: string;
  telephone: string | null;
  representant: string | null;
  ville: string | null;
  solde: number;
  nbFacturesImpayees: number;
};

/**
 * Clients actifs avec une créance positive (solde > 0).
 * Réutilise la même source de vérité que l'état de compte clients
 * (computeSoldeClient : factures - allocations validées - retours + solde d'ouverture).
 */
export function useClientsDebiteurs() {
  return useQuery<ClientDebiteur[]>({
    queryKey: ["clients-debiteurs"],
    staleTime: 60_000,
    queryFn: async () => {
      const PAGE = 1000;
      type ClientRow = {
        client_id: string;
        reference: string;
        nom: string;
        telephone: string | null;
        representant: string | null;
        ville: string | null;
      };
      const clients: ClientRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("clients")
          .select("client_id, reference, nom, telephone, representant, ville")
          .eq("actif", true)
          .order("nom", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        const page = (data ?? []) as ClientRow[];
        clients.push(...page);
        if (page.length < PAGE) break;
      }
      if (clients.length === 0) return [];

      type FactureRow = {
        facture_id: string;
        client_id: string | null;
        montant_total: number | null;
        date_facture: string;
        statut: string | null;
      };
      type One<T> = T | T[] | null;
      type AllocRow = {
        montant: number;
        facture_id: string;
        factures: One<{ client_id: string | null }>;
        paiements: One<{ date_paiement: string; statut: string | null }>;
      };
      type AvoirRow = {
        client_id: string | null;
        montant: number;
        date_retour: string;
        statut: string | null;
      };
      type OuvertureRow = { client_id: string; montant: number };

      // Lectures page par page : une lecture Supabase s'arrête à 1 000 lignes, et une ligne
      // manquante fausserait les soldes (A10, audit du 02/12/2026).
      const [facturesRaw, allocsRaw, avoirsRaw, ouverturesRaw, retoursFac] = await Promise.all([
        fetchAllPages((from, to) =>
          supabase
            .from("factures")
            .select("facture_id, client_id, montant_total, date_facture, statut")
            .not("client_id", "is", null)
            .order("facture_id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("payment_allocations")
            .select("montant, facture_id, factures!inner(client_id), paiements!inner(date_paiement, statut)")
            .eq("paiements.statut", "valide")
            .order("allocation_id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("retours")
            .select("client_id, montant, date_retour, statut")
            .not("client_id", "is", null)
            .neq("statut", "annule")
            .order("retour_id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("soldes_ouverture_clients")
            .select("client_id, montant")
            .order("id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("factures_retours_valides")
            .select("facture_id, montant_retours")
            .order("facture_id")
            .range(from, to),
        ),
      ]);
      const retoursParFacture = new Map<string, number>();
      for (const r of retoursFac) {
        if (r.facture_id) retoursParFacture.set(r.facture_id, Number(r.montant_retours ?? 0));
      }

      // Factures annulées et avoirs exclus : même règle que solde_client_calcule et le relevé.
      const facturesData = (facturesRaw as FactureRow[]).filter((f) => factureCompteDansSolde(f.statut));
      const allocsData = allocsRaw as AllocRow[];
      const avoirsData = avoirsRaw as AvoirRow[];
      const ouverturesData = ouverturesRaw as OuvertureRow[];

      // Reste par facture, net des retours validés (pour compter les factures impayées)
      const payeParFacture = new Map<string, number>();
      for (const a of allocsData) {
        payeParFacture.set(a.facture_id, (payeParFacture.get(a.facture_id) ?? 0) + Number(a.montant ?? 0));
      }
      const impayeesParClient = new Map<string, number>();
      for (const f of facturesData) {
        if (!f.client_id) continue;
        const reste = resteFacture({
          montant_total: f.montant_total,
          montant_paye: payeParFacture.get(f.facture_id) ?? 0,
          montant_retours: retoursParFacture.get(f.facture_id) ?? 0,
        });
        if (reste > 0.01) {
          impayeesParClient.set(f.client_id, (impayeesParClient.get(f.client_id) ?? 0) + 1);
        }
      }

      const byClient = new Map<
        string,
        {
          factures: Array<{ facture_id: string; date_facture: string; montant_total: number | null }>;
          paiements: Array<{ date_paiement: string; montant: number | null; statut: string | null }>;
          avoirs: Array<{ date_retour: string; montant: number | null; statut: string | null }>;
          remboursements: Array<{ date_remboursement: string; montant: number | null; statut: string | null }>;
          soldeOuvertureRow: number;
        }
      >();
      const bucket = (id: string) => {
        let b = byClient.get(id);
        if (!b) {
          b = { factures: [], paiements: [], avoirs: [], remboursements: [], soldeOuvertureRow: 0 };
          byClient.set(id, b);
        }
        return b;
      };
      for (const o of ouverturesData) bucket(o.client_id).soldeOuvertureRow += Number(o.montant ?? 0);
      for (const f of facturesData) {
        if (!f.client_id) continue;
        bucket(f.client_id).factures.push({
          facture_id: f.facture_id,
          date_facture: f.date_facture,
          montant_total: Number(f.montant_total ?? 0),
        });
      }
      for (const a of allocsData) {
        const cid = Array.isArray(a.factures) ? a.factures[0]?.client_id : a.factures?.client_id;
        const pay = Array.isArray(a.paiements) ? a.paiements[0] : a.paiements;
        if (!cid || !pay) continue;
        bucket(cid).paiements.push({
          date_paiement: pay.date_paiement,
          montant: Number(a.montant ?? 0),
          statut: pay.statut ?? null,
        });
      }
      for (const r of avoirsData) {
        if (!r.client_id) continue;
        bucket(r.client_id).avoirs.push({
          date_retour: r.date_retour,
          montant: Number(r.montant ?? 0),
          statut: r.statut ?? null,
        });
      }

      const rembData = await fetchAllPages((from, to) =>
        supabase
          .from("remboursements_clients")
          .select("client_id, date_remboursement, montant, statut")
          .eq("statut", "valide")
          .order("remboursement_id")
          .range(from, to),
      );
      for (const r of rembData) {
        bucket(r.client_id).remboursements.push({
          date_remboursement: r.date_remboursement,
          montant: Number(r.montant ?? 0),
          statut: r.statut,
        });
      }

      const rows: ClientDebiteur[] = [];
      for (const c of clients) {
        const b = byClient.get(c.client_id);
        const solde = b
          ? computeSoldeClient({
              clientId: c.client_id,
              dateDebut: null,
              dateFin: null,
              soldeOuvertureRow: b.soldeOuvertureRow,
              factures: b.factures,
              paiements: b.paiements,
              avoirs: b.avoirs,
              remboursements: b.remboursements,
            }).solde
          : 0;
        if (solde <= 0.01) continue;
        rows.push({
          ...c,
          solde,
          nbFacturesImpayees: impayeesParClient.get(c.client_id) ?? 0,
        });
      }
      rows.sort((a, b) => Number(b.solde) - Number(a.solde));
      return rows;
    },
  });
}
