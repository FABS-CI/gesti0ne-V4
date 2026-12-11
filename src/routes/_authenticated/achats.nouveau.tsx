import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  FileClock,
  Loader2,
  Save,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { ProductCoverThumb } from "@/components/produits/ProductCoverThumb";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, formatFCFA } from "@/lib/format";
import { formatDocumentReference } from "@/lib/document-reference";
import { listFournisseurs } from "@/lib/fournisseurs-api";
import { type Produit } from "@/lib/produits-api";
import { listDepots } from "@/lib/depots-api";
import {
  creerCommandeFournisseur,
  enregistrerReception,
  getAchat,
  getAchatLignes,
  getCommandeFournisseurLignes,
  listCommandesFournisseursSuivi,
  modifierApprovisionnement,
} from "@/lib/achats-api";
import { erreurQuantiteCommandee } from "@/lib/achats-quantite-commandee";
import { natureAppro, type NatureAppro } from "@/lib/appro-suivi";
import { invalidateAchat } from "@/lib/cache-invalidation";
import { usePermissions } from "@/hooks/use-permissions";
import { InfosGeneralesSection } from "@/components/achats/nouveau/InfosGeneralesSection";
import {
  LignesProduitsSection,
  emptyLigne,
  montantLigne,
  type LigneUI,
} from "@/components/achats/nouveau/LignesProduitsSection";
import {
  ReceptionCommandeSection,
  montantLigneRecue,
} from "@/components/achats/nouveau/ReceptionCommandeSection";
import { RecapReceptionCard } from "@/components/achats/nouveau/RecapReceptionCard";
import { QuickCreateProduitDialog } from "@/components/achats/nouveau/QuickCreateProduitDialog";
import { useServerDraft } from "@/hooks/use-server-draft";
import { DraftRestoreBanner } from "@/components/ui/draft-restore-banner";
import { RouteError, RouteNotFound } from "@/components/route-boundaries";

type SearchNouveau = { edit?: string; commande?: string; mode?: NatureAppro };

const MODES: Array<{ value: NatureAppro; label: string; aide: string; icon: typeof Truck }> = [
  {
    value: "reception",
    label: "Avec commande fournisseur",
    aide: "Réceptionner tout ou partie d'une commande déjà passée",
    icon: Truck,
  },
  {
    value: "direct",
    label: "Approvisionnement direct",
    aide: "Marchandise reçue sans commande préalable",
    icon: ShoppingBag,
  },
  {
    value: "commande",
    label: "Nouvelle commande fournisseur",
    aide: "Commander : aucune entrée en stock avant réception",
    icon: ClipboardList,
  },
];

export const Route = createFileRoute("/_authenticated/achats/nouveau")({
  component: NouvelApprovisionnementPage,
  validateSearch: (s: Record<string, unknown>): SearchNouveau => ({
    edit: typeof s.edit === "string" && s.edit ? String(s.edit) : undefined,
    commande: typeof s.commande === "string" && s.commande ? String(s.commande) : undefined,
    mode:
      s.mode === "commande" || s.mode === "reception" || s.mode === "direct" ? s.mode : undefined,
  }),
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const messageErreur = (e: unknown) =>
  e instanceof Error
    ? e.message
    : typeof e === "object" && e !== null && "message" in e
      ? String((e as { message: unknown }).message)
      : "Erreur";

function NouvelApprovisionnementPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { has, isLoading: permLoading } = usePermissions();
  const search = Route.useSearch();
  const editId = search.edit;
  const isEdit = !!editId;
  const canManageBase = has(isEdit ? "achats.modifier" : "achats.creer");

  const [mode, setMode] = useState<NatureAppro>(
    search.mode ?? (search.commande ? "reception" : "direct"),
  );
  const [fournisseurId, setFournisseurId] = useState<string>("");
  const [depotId, setDepotId] = useState<string>("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [referenceFournisseur, setReferenceFournisseur] = useState("");
  const [notes, setNotes] = useState("");
  const [lignes, setLignes] = useState<LigneUI[]>([emptyLigne()]);
  const [commandeId, setCommandeId] = useState<string>(search.commande ?? "");
  const [qtesRecues, setQtesRecues] = useState<Record<string, number>>({});

  const [quickOpen, setQuickOpen] = useState(false);
  const [quickIndex, setQuickIndex] = useState<number | null>(null);
  /** Action demandée dans la boîte de confirmation : brouillon ou validation. */
  const [confirm, setConfirm] = useState<null | { valider: boolean }>(null);

  const { data: existingAchat } = useQuery({
    queryKey: ["achat", editId],
    enabled: isEdit,
    queryFn: () => getAchat(editId!),
  });
  const { data: existingLignes } = useQuery({
    queryKey: ["achat-lignes", editId],
    enabled: isEdit,
    queryFn: () => getAchatLignes(editId!),
  });
  const natureExistante = existingAchat ? natureAppro(existingAchat) : null;
  /** Ancien approvisionnement direct déjà reçu : modification comme avant 0147 (sans brouillon). */
  const editionHistorique =
    isEdit && natureExistante === "direct" && existingAchat?.statut !== "brouillon";
  /** Réception de commande validée : verrouillée par la base. */
  const receptionValidee =
    isEdit && natureExistante === "reception" && existingAchat?.statut !== "brouillon";
  // Un brouillon se reprend avec le droit de création (comme les commandes clients en brouillon).
  const canManage =
    canManageBase || (isEdit && existingAchat?.statut === "brouillon" && has("achats.creer"));

  useEffect(() => {
    if (!isEdit || !existingAchat || !existingLignes) return;
    setMode(natureAppro(existingAchat));
    setFournisseurId(existingAchat.fournisseur_id ?? "");
    if (existingAchat.depot_id) setDepotId(existingAchat.depot_id);
    setDate(existingAchat.date_achat);
    setReferenceFournisseur(existingAchat.reference_fournisseur ?? "");
    setNotes(existingAchat.notes ?? "");
    if (existingAchat.commande_achat_id) {
      setCommandeId(existingAchat.commande_achat_id);
      setQtesRecues(
        Object.fromEntries(existingLignes.map((l) => [l.produit_id ?? "", Number(l.quantite)])),
      );
    }
    setLignes(
      existingLignes.length
        ? existingLignes.map((l) => ({
            produit_id: l.produit_id,
            reference_produit: l.reference_produit ?? "",
            designation: l.designation,
            quantite: Number(l.quantite),
            quantite_commandee: l.quantite_commandee ?? null,
            prix_unitaire: Number(l.prix_unitaire),
            remise_pct: Number(l.remise_pct ?? 0),
            cover_path: l.produits?.cover_path,
            cover_thumb_path: l.produits?.cover_thumb_path,
          }))
        : [emptyLigne()],
    );
  }, [isEdit, existingAchat, existingLignes]);

  const { data: depots = [] } = useQuery({
    queryKey: ["depots", "approv-form"],
    queryFn: () => listDepots(),
  });
  const { data: fournisseurs = [] } = useQuery({
    queryKey: ["fournisseurs", ""],
    queryFn: () => listFournisseurs(),
  });
  const depotsActifs = useMemo(() => depots.filter((d) => d.actif), [depots]);
  useEffect(() => {
    if (!depotId && depotsActifs.length > 0) {
      const principal = depotsActifs.find((d) => d.is_principal) ?? depotsActifs[0];
      if (principal) setDepotId(principal.depot_id);
    }
  }, [depotId, depotsActifs]);

  // Réception d'une commande : commandes encore à recevoir, puis lignes de la commande choisie.
  const { data: commandesOuvertes = [] } = useQuery({
    queryKey: ["commandes-fournisseurs", "ouvertes"],
    enabled: mode === "reception",
    queryFn: () => listCommandesFournisseursSuivi({ ouvertes: true }),
  });
  const { data: commandeChoisie } = useQuery({
    queryKey: ["commandes-fournisseurs", "suivi", commandeId],
    enabled: mode === "reception" && !!commandeId,
    queryFn: async () => (await listCommandesFournisseursSuivi({ ids: [commandeId] }))[0] ?? null,
  });
  const { data: lignesCommande = [] } = useQuery({
    queryKey: ["commande-fournisseur-lignes", commandeId],
    enabled: mode === "reception" && !!commandeId,
    queryFn: () => getCommandeFournisseurLignes(commandeId),
  });
  const commandesProposees = useMemo(() => {
    // La commande d'un brouillon reste proposée même si elle n'apparaît plus comme ouverte.
    if (
      commandeChoisie &&
      !commandesOuvertes.some((c) => c.achat_id === commandeChoisie.achat_id)
    ) {
      return [commandeChoisie, ...commandesOuvertes];
    }
    return commandesOuvertes;
  }, [commandesOuvertes, commandeChoisie]);
  useEffect(() => {
    if (mode !== "reception" || !commandeChoisie) return;
    setFournisseurId(commandeChoisie.fournisseur_id ?? "");
    if (!isEdit && commandeChoisie.depot_id) setDepotId(commandeChoisie.depot_id);
  }, [mode, commandeChoisie, isEdit]);

  const estReception = mode === "reception";
  const montantTotal = useMemo(
    () =>
      estReception
        ? lignesCommande.reduce(
            (s, l) => s + montantLigneRecue(l, qtesRecues[l.produit_id] ?? 0),
            0,
          )
        : lignes.reduce((s, l) => s + montantLigne(l), 0),
    [estReception, lignesCommande, qtesRecues, lignes],
  );
  const qteTotale = useMemo(
    () =>
      estReception
        ? lignesCommande.reduce((s, l) => s + (qtesRecues[l.produit_id] ?? 0), 0)
        : lignes.reduce((s, l) => s + (l.quantite || 0), 0),
    [estReception, lignesCommande, qtesRecues, lignes],
  );
  const recap = useMemo(
    () =>
      estReception
        ? {
            commandee: lignesCommande.reduce((s, l) => s + l.quantite_commandee, 0),
            dejaRecue: lignesCommande.reduce((s, l) => s + l.quantite_recue, 0),
            recueAujourdhui: qteTotale,
          }
        : {
            commandee: lignes.reduce((s, l) => s + (l.quantite_commandee ?? l.quantite ?? 0), 0),
            dejaRecue: 0,
            recueAujourdhui: qteTotale,
          },
    [estReception, lignesCommande, lignes, qteTotale],
  );

  // Brouillon serveur (reprise de saisie) — création uniquement
  const draftValue = useMemo(
    () => ({
      mode,
      fournisseurId,
      depotId,
      date,
      referenceFournisseur,
      notes,
      lignes,
      commandeId,
      qtesRecues,
    }),
    [
      mode,
      fournisseurId,
      depotId,
      date,
      referenceFournisseur,
      notes,
      lignes,
      commandeId,
      qtesRecues,
    ],
  );
  const draft = useServerDraft<typeof draftValue>({
    docType: "bon_reception",
    value: draftValue,
    enabled: !isEdit,
    isEmpty: (v) =>
      !v.fournisseurId &&
      !v.commandeId &&
      (v.lignes ?? []).every((l) => !l.produit_id && !l.designation),
  });

  // Clé d'idempotence stable pour toute la durée de saisie (anti-doublon)
  const idempotencyKey = useMemo(
    () =>
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `appro-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    [],
  );

  const saveMutation = useMutation({
    mutationFn: ({ valider }: { valider: boolean }) => {
      const base = {
        fournisseur_id: fournisseurId,
        depot_id: depotId,
        date_achat: date,
        reference_fournisseur: referenceFournisseur || null,
        notes: notes || null,
        idempotency_key: isEdit ? null : idempotencyKey,
      };
      if (estReception) {
        return enregistrerReception({
          ...base,
          achat_id: isEdit ? editId : null,
          commande_achat_id: commandeId,
          valider,
          lignes: lignesCommande.map((l) => ({
            produit_id: l.produit_id,
            designation: l.designation,
            quantite: qtesRecues[l.produit_id] ?? 0,
            prix_unitaire: Number(l.prix_unitaire),
          })),
        });
      }
      const lignesSaisies = lignes.map((l) => ({
        produit_id: l.produit_id,
        reference_produit: l.reference_produit || null,
        designation: l.designation,
        quantite: l.quantite,
        quantite_commandee: l.quantite_commandee ?? null,
        prix_unitaire: l.prix_unitaire,
        remise_pct: l.remise_pct ?? 0,
      }));
      if (mode === "commande") {
        return isEdit
          ? modifierApprovisionnement(editId!, { ...base, lignes: lignesSaisies })
          : creerCommandeFournisseur({ ...base, lignes: lignesSaisies });
      }
      if (editionHistorique)
        return modifierApprovisionnement(editId!, { ...base, lignes: lignesSaisies });
      return enregistrerReception({
        ...base,
        achat_id: isEdit ? editId : null,
        valider,
        lignes: lignesSaisies,
      });
    },
    onSuccess: (_data, { valider }) => {
      toast.success(
        mode === "commande"
          ? isEdit
            ? "Commande fournisseur modifiée"
            : "Commande fournisseur enregistrée : aucune entrée en stock avant réception"
          : editionHistorique
            ? "Approvisionnement modifié avec succès"
            : valider
              ? "Réception validée : les quantités reçues sont entrées en stock"
              : "Brouillon enregistré : aucune entrée en stock",
      );
      invalidateAchat(qc, { fournisseurId, ...(editId ? { achatId: editId } : {}) });
      qc.invalidateQueries({ queryKey: ["commandes-fournisseurs"] });
      qc.invalidateQueries({ queryKey: ["commande-fournisseur-lignes"] });
      if (!isEdit) void draft.markConverted();
      setConfirm(null);
      navigate({ to: "/achats" });
    },
    onError: (e: unknown) => toast.error(messageErreur(e)),
  });

  function updateLigne(i: number, patch: Partial<LigneUI>) {
    setLignes((arr) => arr.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }
  function addLigne() {
    setLignes((arr) => [...arr, emptyLigne()]);
  }
  function removeLigne(i: number) {
    setLignes((arr) => (arr.length === 1 ? arr : arr.filter((_, idx) => idx !== i)));
  }
  function onPickProduit(i: number, p: Produit | null) {
    if (!p) {
      updateLigne(i, {
        produit_id: null,
        reference_produit: "",
        designation: "",
        prix_unitaire: 0,
      });
      return;
    }
    updateLigne(i, {
      produit_id: p.produit_id,
      reference_produit: p.reference,
      designation: p.titre,
      prix_unitaire: p.prix_achat || 0,
      cover_path: p.cover_path,
      cover_thumb_path: p.cover_thumb_path,
    });
  }

  function validate(): string | null {
    if (!depotId) return "Sélectionnez un dépôt de destination";
    if (estReception) {
      if (!commandeId) return "Sélectionnez la commande fournisseur à réceptionner";
      for (const l of lignesCommande) {
        const q = qtesRecues[l.produit_id] ?? 0;
        if (q < 0) return `${l.designation} : quantité négative`;
        if (!Number.isInteger(q)) return `${l.designation} : quantité non entière`;
        if (q > l.quantite_commandee - l.quantite_recue) {
          return `${l.designation} : ${q} reçus dépassent le reste à recevoir (${l.quantite_commandee - l.quantite_recue})`;
        }
      }
      if (qteTotale <= 0) return "Saisissez au moins une quantité reçue";
      return null;
    }
    if (!fournisseurId) return "Sélectionnez un fournisseur";
    if (lignes.length === 0) return "Ajoutez au moins une ligne produit";
    const vus = new Set<string>();
    for (const [i, l] of lignes.entries()) {
      if (!l.produit_id) return `Ligne ${i + 1} : sélectionnez un produit`;
      if (vus.has(l.produit_id))
        return `Ligne ${i + 1} : ce produit figure déjà dans une autre ligne`;
      vus.add(l.produit_id);
      if (!l.quantite || l.quantite <= 0 || !Number.isInteger(l.quantite))
        return `Ligne ${i + 1} : quantité invalide`;
      const erreurCommandee = erreurQuantiteCommandee(l.quantite_commandee);
      if (erreurCommandee) return `Ligne ${i + 1} : ${erreurCommandee}`;
      if (l.prix_unitaire < 0) return `Ligne ${i + 1} : prix d'achat invalide`;
    }
    return null;
  }

  function demander(valider: boolean) {
    const err = validate();
    if (err) {
      toast.error(err);
      return;
    }
    setConfirm({ valider });
  }

  const fournisseurNom =
    fournisseurs.find((f) => f.fournisseur_id === fournisseurId)?.raison_sociale ??
    commandeChoisie?.fournisseur_nom ??
    "—";
  const depotNom = depotsActifs.find((d) => d.depot_id === depotId)?.nom ?? "—";
  const lignesResume = estReception
    ? lignesCommande
        .filter((l) => (qtesRecues[l.produit_id] ?? 0) > 0)
        .map((l) => ({
          designation: l.designation,
          reference_produit: l.reference_produit ?? "",
          quantite: qtesRecues[l.produit_id] ?? 0,
          prix_unitaire: Number(l.prix_unitaire),
          total: montantLigneRecue(l, qtesRecues[l.produit_id] ?? 0),
          cover_path: undefined as string | null | undefined,
          cover_thumb_path: undefined as string | null | undefined,
          quantite_commandee: null as number | null,
        }))
    : lignes.map((l) => ({ ...l, total: montantLigne(l) }));

  if (!permLoading && !canManage) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">
          Vous n'avez pas l'autorisation d'enregistrer un approvisionnement.
        </p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/achats">Retour à la liste</Link>
        </Button>
      </div>
    );
  }

  if (receptionValidee) {
    return (
      <div className="space-y-4 p-6">
        <p className="text-muted-foreground">
          Cette réception est validée : ses quantités sont entrées en stock et ne peuvent plus être
          modifiées.
        </p>
        <Button asChild variant="outline">
          <Link to="/achats/$achatId" params={{ achatId: editId! }}>
            Voir la réception
          </Link>
        </Button>
      </div>
    );
  }

  const titre = isEdit
    ? mode === "commande"
      ? "Modifier la commande fournisseur"
      : mode === "reception"
        ? "Modifier la réception (brouillon)"
        : "Modifier l'approvisionnement"
    : mode === "commande"
      ? "Nouvelle commande fournisseur"
      : "Nouvel Approvisionnement";

  return (
    <div className="space-y-6 p-1">
      <div className="flex items-center gap-3">
        <Button aria-label="Retour" asChild variant="ghost" size="icon">
          <Link to="/achats">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <ShoppingBag className="h-6 w-6 text-primary" />
        <div>
          <h1 className="ds-page-title">{titre}</h1>
          <p className="text-sm text-muted-foreground">
            {mode === "commande"
              ? "Commande passée au fournisseur : le stock n'augmente qu'à la réception"
              : "Réception de marchandises livrées par un fournisseur"}
          </p>
        </div>
      </div>

      {!isEdit && draft.pendingDraft ? (
        <DraftRestoreBanner
          label="bon de réception"
          updatedAt={draft.pendingDraft.updatedAt}
          onDiscard={() => void draft.discard()}
          onRestore={() => {
            const v = draft.restore();
            if (!v) return;
            setMode(v.mode ?? "direct");
            setFournisseurId(v.fournisseurId ?? "");
            setDepotId(v.depotId ?? "");
            setDate(v.date ?? date);
            setReferenceFournisseur(v.referenceFournisseur ?? "");
            setNotes(v.notes ?? "");
            setLignes(v.lignes?.length ? v.lignes : [emptyLigne()]);
            setCommandeId(v.commandeId ?? "");
            setQtesRecues(v.qtesRecues ?? {});
          }}
        />
      ) : null}

      {!isEdit ? (
        <section className="rounded-md border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Type d'opération</h2>
          <div
            className="grid gap-3 md:grid-cols-3"
            role="radiogroup"
            aria-label="Type d'opération"
          >
            {MODES.map((m) => {
              const actif = mode === m.value;
              const Icone = m.icon;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={actif}
                  onClick={() => setMode(m.value)}
                  className={`flex items-start gap-3 rounded-md border p-3 text-left transition-colors ${
                    actif ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"
                  }`}
                >
                  <Icone
                    className={`mt-0.5 h-5 w-5 shrink-0 ${actif ? "text-primary" : "text-muted-foreground"}`}
                  />
                  <span>
                    <span className="block font-semibold">{m.label}</span>
                    <span className="block text-xs text-muted-foreground">{m.aide}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      <InfosGeneralesSection
        fournisseurId={fournisseurId}
        onFournisseurChange={setFournisseurId}
        depotId={depotId}
        onDepotChange={setDepotId}
        depotsActifs={depotsActifs}
        date={date}
        onDateChange={setDate}
        referenceFournisseur={referenceFournisseur}
        onReferenceFournisseurChange={setReferenceFournisseur}
        notes={notes}
        onNotesChange={setNotes}
        fournisseurVerrouille={
          estReception ? (commandeChoisie?.fournisseur_nom ?? "— choisissez la commande —") : null
        }
        commandeAssociee={
          estReception && commandeChoisie
            ? formatDocumentReference(commandeChoisie.reference)
            : null
        }
      />

      {estReception ? (
        <ReceptionCommandeSection
          commandes={commandesProposees}
          commandeId={commandeId}
          onCommandeChange={(id) => {
            setCommandeId(id);
            setQtesRecues({});
          }}
          commandeVerrouillee={isEdit}
          lignes={lignesCommande}
          qtes={qtesRecues}
          onQteChange={(pid, q) => setQtesRecues((m) => ({ ...m, [pid]: q }))}
        />
      ) : (
        <LignesProduitsSection
          lignes={lignes}
          onUpdate={updateLigne}
          onAdd={addLigne}
          onRemove={removeLigne}
          onPick={onPickProduit}
          onOpenQuickCreate={(i) => {
            setQuickIndex(i);
            setQuickOpen(true);
          }}
          qteTotale={qteTotale}
          montantTotal={montantTotal}
          titre={mode === "commande" ? "2. Produits commandés" : "2. Produits livrés"}
          libelleQte={mode === "commande" ? "Qté commandée" : "Qté reçue"}
          avecQtePrevue={mode === "direct" && !editionHistorique}
        />
      )}

      {mode !== "commande" && (!estReception || lignesCommande.length > 0) ? (
        <RecapReceptionCard totaux={recap} />
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" asChild>
          <Link to="/achats">Annuler</Link>
        </Button>
        {mode === "commande" || editionHistorique ? (
          <Button onClick={() => demander(false)} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {mode === "commande" ? "Enregistrer la commande" : "Enregistrer"}
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              onClick={() => demander(false)}
              disabled={saveMutation.isPending}
            >
              <FileClock className="mr-2 h-4 w-4" /> Enregistrer en brouillon
            </Button>
            <Button onClick={() => demander(true)} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Valider la réception
            </Button>
          </>
        )}
      </div>

      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {mode === "commande"
                ? "Confirmer la commande fournisseur"
                : confirm?.valider
                  ? "Valider la réception"
                  : editionHistorique
                    ? "Confirmer l'approvisionnement"
                    : "Enregistrer le brouillon"}
            </DialogTitle>
            <DialogDescription>
              {mode === "commande"
                ? "La commande n'entre pas en stock : seules ses réceptions validées le feront."
                : confirm?.valider
                  ? "Les quantités reçues entrent en stock dans le dépôt choisi. Une réception validée ne se modifie plus."
                  : editionHistorique
                    ? "Vérifiez les informations avant enregistrement."
                    : "Un brouillon n'entre pas en stock : il faudra le valider."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-muted-foreground">Fournisseur</div>
                <div className="font-medium">{fournisseurNom}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Magasin / Dépôt</div>
                <div className="font-medium">{depotNom}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Date</div>
                <div className="font-medium">{formatDate(date)}</div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {estReception ? "Commande fournisseur" : "Référence fournisseur"}
                </div>
                <div className="font-medium">
                  {estReception && commandeChoisie
                    ? formatDocumentReference(commandeChoisie.reference)
                    : referenceFournisseur || "—"}
                </div>
              </div>
            </div>
            <div className="max-h-64 overflow-auto rounded-md border">
              <table className="w-full text-sm table-zebra-orange table-print-borders">
                <thead className="border-b bg-muted/50">
                  <tr>
                    <th className="p-2 text-left">Produit</th>
                    {mode === "direct" ? <th className="p-2 text-right">Qté commandée</th> : null}
                    <th className="p-2 text-right">
                      {mode === "commande" ? "Qté commandée" : "Qté reçue"}
                    </th>
                    <th className="p-2 text-right">P.U.</th>
                    <th className="p-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {lignesResume.map((l, i) => (
                    <tr key={i} className="border-t">
                      <td className="flex items-center gap-2 p-2">
                        <ProductCoverThumb
                          produit={{
                            titre: l.designation,
                            cover_path: l.cover_path,
                            cover_thumb_path: l.cover_thumb_path,
                          }}
                          size="xs"
                        />
                        <div className="flex flex-col">
                          <span>{l.designation}</span>
                          {l.reference_produit ? (
                            <span className="text-xs text-muted-foreground">
                              ({l.reference_produit})
                            </span>
                          ) : null}
                        </div>
                      </td>
                      {mode === "direct" ? <td className="p-2 text-right">{l.quantite_commandee ?? "—"}</td> : null}
                      <td className="p-2 text-right">{l.quantite}</td>
                      <td className="p-2 text-right">{formatFCFA(l.prix_unitaire)}</td>
                      <td className="p-2 text-right font-medium">{formatFCFA(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-between border-t pt-3">
              <span className="text-muted-foreground">
                Articles : <b>{lignesResume.length}</b> · Quantité totale : <b>{qteTotale}</b>
              </span>
              <span className="text-base font-bold">
                Montant total : {formatFCFA(montantTotal)}
              </span>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              variant="ghost"
              onClick={() => setConfirm(null)}
              disabled={saveMutation.isPending}
            >
              Retour à la modification
            </Button>
            <Button
              onClick={() => confirm && saveMutation.mutate(confirm)}
              disabled={saveMutation.isPending}
            >
              {confirm?.valider ? (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {saveMutation.isPending
                ? "Enregistrement…"
                : mode === "commande"
                  ? "Confirmer la commande"
                  : confirm?.valider
                    ? "Valider et entrer en stock"
                    : editionHistorique
                      ? "Confirmer l'approvisionnement"
                      : "Enregistrer le brouillon"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <QuickCreateProduitDialog
        open={quickOpen}
        onOpenChange={(o) => {
          setQuickOpen(o);
          if (!o) setQuickIndex(null);
        }}
        onCreated={(p) => {
          qc.invalidateQueries({ queryKey: ["produits"] });
          if (quickIndex != null) {
            updateLigne(quickIndex, {
              produit_id: p.produit_id,
              reference_produit: p.reference,
              designation: p.titre,
              prix_unitaire: p.prix_achat || 0,
            });
          }
          setQuickOpen(false);
          setQuickIndex(null);
        }}
      />
    </div>
  );
}
