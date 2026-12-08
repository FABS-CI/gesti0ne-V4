import { PageHeader } from "@/components/common/PageHeader";
import { formatDocumentReference } from "@/lib/document-reference";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ShoppingCart } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FloatingCalculator } from "@/components/commandes/FloatingCalculator";
import { CommandeForm, type CommandeFormValues } from "@/components/commandes/CommandeForm";
import { usePermissions } from "@/hooks/use-permissions";
import { getCommande, getCommandeLignes, peutModifierCommande } from "@/lib/commandes-api";
import { RouteError, RouteNotFound } from "@/components/route-boundaries";

export const Route = createFileRoute("/_authenticated/commandes/$commandeId/modifier")({
  component: CommandeModifierPage,
  head: () => ({ meta: [
    { title: "Modifier une commande | GESTI-ONE FABS-CI" },
    { name: "description", content: "Modification des produits, quantités et montants d’une commande FABS-CI." },
    { property: "og:title", content: "Modifier une commande | GESTI-ONE FABS-CI" },
    { property: "og:description", content: "Modification des produits, quantités et montants d’une commande FABS-CI." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function CommandeModifierPage() {
  const { commandeId } = Route.useParams();
  const navigate = useNavigate();
  const { has: hasPermission, isLoading: permissionsLoading } = usePermissions();

  const { data: commande, isLoading } = useQuery({
    queryKey: ["commande", commandeId],
    queryFn: () => getCommande(commandeId),
  });
  const { data: lignes, isLoading: lignesLoading } = useQuery({
    queryKey: ["commande-lignes", commandeId],
    queryFn: () => getCommandeLignes(commandeId),
  });

  const canEdit = commande
    ? peutModifierCommande(commande.statut, hasPermission)
    : hasPermission("commandes.modifier") || hasPermission("commandes.creer");

  useEffect(() => {
    if (permissionsLoading) return;
    if (!commande) return;
    if (commande.statut === "annulee") {
      toast.error("Cette commande est annulée : elle ne peut plus être modifiée");
      navigate({ to: "/commandes/$commandeId", params: { commandeId } });
    }
  }, [commande, commandeId, navigate, permissionsLoading]);

  if (!permissionsLoading && !canEdit) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">
          Vous n'avez pas l'autorisation de modifier une commande.
        </p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/commandes">Retour à la liste</Link>
        </Button>
      </div>
    );
  }

  if (permissionsLoading || isLoading || lignesLoading || !commande) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const initialValues: Partial<CommandeFormValues> = {
    date_commande: commande.date_commande,
    depot_id: commande.depot_id ?? "",
    client_id: commande.client_id ?? "",
    etablissement: commande.etablissement ?? commande.client_nom ?? "",
    representant_nom: commande.representant_nom ?? "",
    telephone: commande.telephone ?? "",
    ville: commande.ville ?? "",
    adresse: commande.adresse ?? "",
    
    remise_globale_pct: Number(commande.remise_globale_pct ?? 0),
    taux_tva: Number(commande.taux_tva ?? 0),
    // Anciennes commandes sans frais : NULL → « Aucun frais »
    type_frais_transport:
      commande.type_frais_transport === "livraison" || commande.type_frais_transport === "expedition"
        ? commande.type_frais_transport
        : "aucun",
    montant_frais_transport:
      commande.type_frais_transport ? Number(commande.montant_frais_transport ?? 0) : undefined,
    lignes: (() => {
      const map = new Map<
        string,
        {
          produit_id: string;
          reference_produit: string;
          designation: string;
          quantite: number;
          prix_unitaire: number;
          remise_pct: number;
          cover_path?: string | null;
          cover_thumb_path?: string | null;
        }
      >();
      for (const l of lignes ?? []) {
        const brut = (l.quantite || 0) * (Number(l.prix_unitaire) || 0);
        const remisePct =
          brut > 0
            ? Math.max(
                0,
                Math.min(100, Math.round((1 - Number(l.total_ligne) / brut) * 10000) / 100),
              )
            : 0;
        // Clé de fusion : produit_id si présent, sinon référence, sinon désignation+PU
        const key = l.produit_id
          ? `id:${l.produit_id}`
          : l.reference_produit
            ? `ref:${l.reference_produit}`
            : `des:${l.designation}|${Number(l.prix_unitaire)}`;
        const existing = map.get(key);
        if (existing) {
          existing.quantite += l.quantite;
        } else {
          const prod = l.produits;
          map.set(key, {
            produit_id: l.produit_id ?? "",
            reference_produit: l.reference_produit ?? "",
            designation: l.designation,
            quantite: l.quantite,
            prix_unitaire: Number(l.prix_unitaire),
            remise_pct: Number(l.remise_pct ?? remisePct),
            cover_path: prod?.cover_path || l.cover_path,
            cover_thumb_path: prod?.cover_thumb_path || l.cover_thumb_path,
          });
        }
      }
      return Array.from(map.values());
    })(),
  };

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        className="mb-0"
        backTo="/commandes"
        title={`Modifier la commande ${formatDocumentReference(commande.reference)}`}
        description="Toutes les modifications recalculent automatiquement les totaux et les documents liés."
      />
      <CommandeForm mode="edit" commandeId={commandeId} commandeStatut={commande.statut} initialValues={initialValues} />
      <FloatingCalculator />
    </div>
  );
}
