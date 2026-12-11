import { formatDocumentReference } from "@/lib/document-reference";
import { ProduitLink } from "@/components/common/ProduitLink";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Building2,
  Calendar,
  FileText,
  Pencil,
  Printer,
  ScanEye,
  Tag,
  User,
  Truck,
  CheckCircle2,
  Ban,
  Warehouse,
} from "lucide-react";
import { toast } from "sonner";

import {
  annulerCommandeFournisseur,
  getAchat,
  getAchatLignes,
  getCommandeFournisseurLignes,
  listCommandesFournisseursSuivi,
  listReceptionsDeCommande,
  loadBonReceptionContexte,
  STATUT_ACHAT_LABEL,
  validerReception,
} from "@/lib/achats-api";
import { ETAT_RECEPTION_LABEL, NATURE_APPRO_LABEL, estReceptionValidee, natureAppro, suiviAppro } from "@/lib/appro-suivi";
import { invalidateAchat } from "@/lib/cache-invalidation";
import { usePermissions } from "@/hooks/use-permissions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatDate, formatFCFA, formatNumber } from "@/lib/format";
import { generateApprovisionnementPDF } from "@/lib/pdf/fabsTemplates";
import { buildAchatPdfData } from "@/lib/pdf/achat-pdf-data";
import { printCached, viewCached } from "@/lib/pdf/actions";
import { pdfCacheKey } from "@/lib/pdf/pdfCache";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/common/StatusPill";
import { toneForStatut } from "@/lib/statut-tone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RouteError, RouteNotFound } from "@/components/route-boundaries";
import { friendlyError } from "@/lib/friendly-error";
import { ProductCoverThumb } from "@/components/produits/ProductCoverThumb";

export const Route = createFileRoute("/_authenticated/achats/$achatId")({
  component: AchatDetailPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function frDate(d: string | null | undefined) {
  return d ? formatDate(d) : "—";
}

function AchatDetailPage() {
  const { achatId } = Route.useParams();
  const { data: achat, isLoading } = useQuery({
    queryKey: ["achat", achatId],
    queryFn: () => getAchat(achatId),
  });
  const { data: lignes = [] } = useQuery({
    queryKey: ["achat-lignes", achatId],
    queryFn: () => getAchatLignes(achatId),
  });

  const qc = useQueryClient();
  const { has } = usePermissions();
  const [action, setAction] = useState<null | "valider" | "annuler">(null);
  const nature = achat ? natureAppro(achat) : null;
  // Commande d'origine (réception) ou commande affichée : suivi, lignes et réceptions.
  const commandeId = nature === "commande" ? achatId : (achat?.commande_achat_id ?? null);
  const { data: suiviCommande } = useQuery({
    queryKey: ["commandes-fournisseurs", "suivi", commandeId],
    enabled: !!commandeId,
    queryFn: async () => (await listCommandesFournisseursSuivi({ ids: [commandeId!] }))[0] ?? null,
  });
  const { data: lignesCommande = [] } = useQuery({
    queryKey: ["commande-fournisseur-lignes", commandeId],
    enabled: nature === "commande",
    queryFn: () => getCommandeFournisseurLignes(achatId),
  });
  const { data: receptions = [] } = useQuery({
    queryKey: ["commande-fournisseur-receptions", achatId],
    enabled: nature === "commande",
    queryFn: () => listReceptionsDeCommande(achatId),
  });
  const { data: contexteBR } = useQuery({
    queryKey: ["bon-reception-contexte", achatId, achat?.depot_id, achat?.commande_achat_id],
    enabled: !!achat && nature !== "commande",
    queryFn: () => loadBonReceptionContexte(achat!),
  });

  const actionMutation = useMutation({
    mutationFn: (a: "valider" | "annuler") =>
      a === "valider" ? validerReception(achatId) : annulerCommandeFournisseur(achatId),
    onSuccess: (_d, a) => {
      toast.success(a === "valider" ? "Réception validée : quantités entrées en stock" : "Commande fournisseur annulée");
      invalidateAchat(qc, { achatId, ...(achat?.fournisseur_id ? { fournisseurId: achat.fournisseur_id } : {}) });
      qc.invalidateQueries({ queryKey: ["commandes-fournisseurs"] });
      qc.invalidateQueries({ queryKey: ["commande-fournisseur-lignes"] });
      qc.invalidateQueries({ queryKey: ["commande-fournisseur-receptions"] });
      setAction(null);
    },
    onError: (e: unknown) => {
      toast.error(friendlyError(e, "Opération impossible"));
      setAction(null);
    },
  });

  const buildBlob = async () => {
    if (!achat) throw new Error("Approvisionnement introuvable");
    const contexte = contexteBR ?? (await loadBonReceptionContexte(achat));
    return generateApprovisionnementPDF(buildAchatPdfData(achat, lignes, contexte));
  };
  const cacheKey = pdfCacheKey("BA", achat?.reference ?? achatId, achat?.updated_at);

  const handleView = async () => {
    try {
      await viewCached(cacheKey, buildBlob);
    } catch (e) {
      toast.error(friendlyError(e, "Erreur aperçu"));
    }
  };
  const handlePrint = async () => {
    try {
      await printCached(cacheKey, buildBlob);
    } catch (e) {
      toast.error(friendlyError(e, "Erreur impression"));
    }
  };

  // Auto-print si ?print=1 (déclenche la génération PDF ERP)
  useEffect(() => {
    if (typeof window === "undefined" || !achat) return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("print") === "1") {
      const t = setTimeout(() => {
        void handlePrint();
      }, 400);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [achat]);

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (!achat)
    return (
      <div className="space-y-4">
        <p className="text-muted-foreground">Approvisionnement introuvable.</p>
        <Button asChild variant="outline">
          <Link to="/achats">Retour</Link>
        </Button>
      </div>
    );

  const st = STATUT_ACHAT_LABEL[achat.statut];
  const qteTotale = lignes.reduce((s, l) => s + l.quantite, 0);
  const suivi = suiviAppro(achat, lignes, suiviCommande ?? undefined);
  const estCommande = suivi.nature === "commande";
  const commandeOuverte = estCommande && achat.statut === "commande";
  const nbValidees = receptions.filter((r) => estReceptionValidee(r.statut)).length;
  const modifiable =
    suivi.nature === "reception"
      ? achat.statut === "brouillon"
      : estCommande
        ? commandeOuverte && nbValidees === 0
        : true;
  const nf = (n: number | null | undefined) => formatNumber(n);
  const titreNature = estCommande ? "Commande fournisseur" : suivi.nature === "reception" ? "Réception" : "Approvisionnement";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <Button aria-label="Retour" asChild variant="ghost" size="icon">
            <Link to="/achats">
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
          <div>
            <p className="ds-overline">Achats</p>
            <h1 className="ds-page-title mt-1">
              {titreNature} {formatDocumentReference(achat.reference)}
            </h1>
            <p className="text-sm text-muted-foreground">
              {NATURE_APPRO_LABEL[suivi.nature]}
              {suiviCommande && !estCommande ? (
                <>
                  {" · commande "}
                  <Link to="/achats/$achatId" params={{ achatId: suiviCommande.achat_id }} className="font-mono hover:underline">
                    {formatDocumentReference(suiviCommande.reference)}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {st && (
            <StatusPill tone={toneForStatut(achat.statut)}>{st.label}</StatusPill>
          )}
          {!estCommande ? (
            <>
              <Button variant="outline" size="sm" onClick={handleView}>
                <ScanEye className="h-4 w-4 mr-2" /> Aperçu PDF
              </Button>
              <Button variant="outline" size="sm" onClick={handlePrint}>
                <Printer className="h-4 w-4 mr-2" /> Imprimer
              </Button>
            </>
          ) : null}
          {commandeOuverte && suivi.etat !== "complete" && has("achats.creer") ? (
            <Button asChild size="sm">
              <Link to="/achats/nouveau" search={{ mode: "reception", commande: achatId }}>
                <Truck className="h-4 w-4 mr-2" /> Réceptionner
              </Link>
            </Button>
          ) : null}
          {!estCommande && achat.statut === "brouillon" && has("achats.creer") ? (
            <Button size="sm" onClick={() => setAction("valider")} disabled={actionMutation.isPending}>
              <CheckCircle2 className="h-4 w-4 mr-2" /> Valider la réception
            </Button>
          ) : null}
          {commandeOuverte && nbValidees === 0 && has("achats.modifier") ? (
            <Button variant="outline" size="sm" onClick={() => setAction("annuler")} disabled={actionMutation.isPending}>
              <Ban className="h-4 w-4 mr-2" /> Annuler la commande
            </Button>
          ) : null}
          {modifiable ? (
            <Button asChild size="sm" variant={achat.statut === "brouillon" ? "outline" : "default"}>
              <Link to="/achats/nouveau" search={{ edit: achatId }}>
                <Pencil className="h-4 w-4 mr-2" /> Modifier
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
              <Tag className="h-4 w-4" /> Montant total
            </CardTitle>
          </CardHeader>
          <CardContent className="text-lg font-bold text-primary">
            {formatFCFA(achat.montant)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
              <Building2 className="h-4 w-4" /> Fournisseur
            </CardTitle>
          </CardHeader>
          <CardContent className="font-medium">
            {achat.fournisseurs?.raison_sociale ?? "—"}
            {achat.reference_fournisseur && (
              <p className="text-xs text-muted-foreground mt-1">
                Réf. fournisseur : {achat.reference_fournisseur}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
              <Calendar className="h-4 w-4" /> Date
            </CardTitle>
          </CardHeader>
          <CardContent className="font-medium">{frDate(achat.date_achat)}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
              <User className="h-4 w-4" /> Enregistré par
            </CardTitle>
          </CardHeader>
          <CardContent className="font-medium">
            {achat.created_by_nom ?? "—"}
            <p className="text-xs text-muted-foreground mt-1">{frDate(achat.created_at)}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground">
            <Warehouse className="h-4 w-4" /> Suivi des quantités
            {contexteBR?.depotNom ? <span className="font-normal">· dépôt {contexteBR.depotNom}</span> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-5">
          <div>
            <div className="text-muted-foreground">{suivi.nature === "direct" ? "Qté prévue" : "Qté commandée"}</div>
            <div className="text-lg font-bold tabular-nums">{nf(suivi.commandee)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">{estCommande ? "Reçue (validée)" : "Reçue sur ce bon"}</div>
            <div className="text-lg font-bold tabular-nums text-primary">{nf(suivi.recue)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Reste à recevoir</div>
            <div className="text-lg font-bold tabular-nums">{nf(suivi.reste)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">État</div>
            <div className="text-lg font-bold">{suivi.etat ? ETAT_RECEPTION_LABEL[suivi.etat] : "—"}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Validation</div>
            <div className="text-lg font-bold">{st?.label ?? achat.statut}</div>
          </div>
        </CardContent>
      </Card>

      {estCommande ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Avancement par produit</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Désignation</TableHead>
                  <TableHead>Référence</TableHead>
                  <TableHead className="text-right">Commandée</TableHead>
                  <TableHead className="text-right">Reçue</TableHead>
                  <TableHead className="text-right">Reste</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lignesCommande.map((l) => (
                  <TableRow key={l.ligne_id}>
                    <TableCell className="font-medium">{l.designation}</TableCell>
                    <TableCell className="font-mono text-xs">{l.reference_produit ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{nf(l.quantite_commandee)}</TableCell>
                    <TableCell className="text-right tabular-nums">{nf(l.quantite_recue)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{nf(l.reste_a_recevoir)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {estCommande ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Réceptions de cette commande ({receptions.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {receptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucune réception pour l'instant.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Numéro</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Qté reçue</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead>Enregistré par</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {receptions.map((r) => (
                    <TableRow key={r.achat_id}>
                      <TableCell className="font-mono text-xs">
                        <Link to="/achats/$achatId" params={{ achatId: r.achat_id }} className="hover:underline">
                          {formatDocumentReference(r.reference)}
                        </Link>
                      </TableCell>
                      <TableCell>{frDate(r.date_achat)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {nf((r as { total_quantite?: number }).total_quantite ?? null)}
                      </TableCell>
                      <TableCell>
                        <StatusPill tone={toneForStatut(r.statut)}>{STATUT_ACHAT_LABEL[r.statut]?.label ?? r.statut}</StatusPill>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{r.created_by_nom ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {estCommande ? "Produits commandés" : "Produits livrés"} ({lignes.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {lignes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune ligne enregistrée.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14"></TableHead>
                  <TableHead>Désignation</TableHead>
                  <TableHead>Référence</TableHead>
                  {!estCommande ? <TableHead className="text-right">Qté commandée</TableHead> : null}
                  {suivi.nature === "reception" ? <TableHead className="text-right">Déjà reçue</TableHead> : null}
                  <TableHead className="text-right">{estCommande ? "Qté commandée" : "Qté reçue"}</TableHead>
                  <TableHead className="text-right">Prix unit. (FCFA)</TableHead>
                  <TableHead className="text-right">Remise (%)</TableHead>
                  <TableHead className="text-right">Total (FCFA)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lignes.map((l) => (
                  <TableRow key={l.ligne_id}>
                    <TableCell className="py-1">
                      <ProductCoverThumb
                        produit={l.produits ? { ...l, ...l.produits, titre: l.designation } : { ...l, titre: l.designation }}
                        size="xs"
                        className="shadow-sm"
                      />
                    </TableCell>
                    <TableCell className="font-medium"><ProduitLink produitId={l.produit_id} nom={l.designation} /></TableCell>
                    <TableCell className="font-mono text-xs">
                      {l.reference_produit ?? "—"}
                    </TableCell>
                    {!estCommande ? <TableCell className="text-right">{nf(l.quantite_commandee)}</TableCell> : null}
                    {suivi.nature === "reception" ? (
                      <TableCell className="text-right text-muted-foreground">{nf(l.quantite_deja_recue)}</TableCell>
                    ) : null}
                    <TableCell className="text-right font-semibold">{l.quantite}</TableCell>
                    <TableCell className="text-right">
                      {formatFCFA(Number(l.prix_unitaire))}
                    </TableCell>
                    <TableCell className="text-right">
                      {Number(l.remise_pct ?? 0) > 0
                        ? `${Number(l.remise_pct).toFixed(2)} %`
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {formatFCFA(Number(l.total_ligne))}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell
                    colSpan={3 + (estCommande ? 0 : 1) + (suivi.nature === "reception" ? 1 : 0)}
                    className="text-right font-semibold"
                  >
                    Totaux
                  </TableCell>
                  <TableCell className="text-right font-semibold">{qteTotale}</TableCell>
                  <TableCell />
                  <TableCell />
                  <TableCell className="text-right font-bold">
                    {formatFCFA(achat.montant)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {achat.notes && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">
              <FileText className="inline h-4 w-4 mr-1" /> Observations
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground whitespace-pre-wrap">
            {achat.notes}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!action} onOpenChange={(o) => !o && setAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {action === "valider" ? "Valider cette réception ?" : "Annuler cette commande fournisseur ?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {action === "valider"
                ? `${formatNumber(qteTotale)} unité(s) entreront en stock. La réception ne pourra plus être modifiée.`
                : "Aucune quantité n'a été reçue. Les réceptions encore en brouillon seront annulées avec la commande."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actionMutation.isPending}>Retour</AlertDialogCancel>
            <AlertDialogAction
              disabled={actionMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (action) actionMutation.mutate(action);
              }}
            >
              {action === "valider" ? "Valider et entrer en stock" : "Annuler la commande"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
