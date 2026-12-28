import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Search, Plus, Download, FileDown, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";

import { exportCsv } from "@/lib/export-csv";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  AdvancedSearchBar,
  describeFilters,
  type AdvancedFilters,
} from "@/components/search/AdvancedSearchBar";
import { exportListePDF } from "@/lib/pdf/exportListe";
import { formatFCFA, formatDate, formatNumber } from "@/lib/format";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  buildEmpty,
  dynFrom,
  optionMeta,
  type ResourceConfig,
  type Row,
} from "./resource-manager-types";
import { ResourceTable } from "./ResourceTable";
import { ListCard, ListPageHeader } from "@/components/common/list/ListParts";
import { ResourceFormDialog } from "./ResourceFormDialog";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import { pgSafe } from "@/lib/postgrest-filter";
import { friendlyError } from "@/lib/friendly-error";

// Re-exports (les consommateurs importent ces types depuis ResourceManager).
export type {
  Option,
  FieldDef,
  ColumnDef,
  RowAction,
  AdvancedFiltersConfig,
  ResourceConfig,
  ComputeDefaultsFn,
} from "./resource-manager-types";

const MOIS_FR = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];

export function ResourceManager({ config }: { config: ResourceConfig }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [statutFilter, setStatutFilter] = useState("all");
  const q = useDebouncedValue(search, 300);
  const [advanced, setAdvanced] = useState<AdvancedFilters>({});
  const [mois, setMois] = useState("all");
  const [annee, setAnnee] = useState(String(new Date().getFullYear()));

  // Lecture initiale des filtres depuis l'adresse (option syncFiltersToUrl).
  useEffect(() => {
    if (!config.syncFiltersToUrl) return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("q")) setSearch(sp.get("q")!);
    if (sp.get("statut")) setStatutFilter(sp.get("statut")!);
    if (sp.get("mois")) setMois(sp.get("mois")!);
    if (sp.get("annee")) setAnnee(sp.get("annee")!);
    const adv = sp.get("f");
    if (adv) {
      try {
        setAdvanced(JSON.parse(adv) as AdvancedFilters);
      } catch {
        /* filtre illisible ignoré */
      }
    }
  }, [config.syncFiltersToUrl]);

  useEffect(() => {
    if (!config.syncFiltersToUrl) return;
    const url = new URL(window.location.href);
    const setOrDel = (k: string, v: string | null) =>
      v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
    setOrDel("q", q || null);
    setOrDel("statut", statutFilter !== "all" ? statutFilter : null);
    setOrDel("mois", mois !== "all" ? mois : null);
    setOrDel("annee", mois !== "all" ? annee : null);
    setOrDel("f", Object.keys(advanced).length ? JSON.stringify(advanced) : null);
    window.history.replaceState(window.history.state, "", url.toString());
  }, [config.syncFiltersToUrl, q, statutFilter, mois, annee, advanced]);

  const periodeActive = !!config.periodFilter && mois !== "all" && /^\d{4}$/.test(annee);
  function resetFiltres() {
    setSearch("");
    setStatutFilter("all");
    setMois("all");
    setAnnee(String(new Date().getFullYear()));
    setAdvanced({});
  }

  // Auto-open new dialog if ?new=true
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "true") {
      openNew();
      // Remove the param to avoid re-opening on manual reload
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("new");
      window.history.replaceState({}, "", nextUrl.toString());
    }
  }, []);


  const advCols = {
    reference: config.advancedFilters?.columns?.reference ?? "reference",
    client: config.advancedFilters?.columns?.client ?? "client_nom",
    telephone: config.advancedFilters?.columns?.telephone ?? "telephone",
    commercial: config.advancedFilters?.columns?.commercial ?? "representant",
    ville: config.advancedFilters?.columns?.ville ?? "ville",
    date: config.advancedFilters?.columns?.date ?? "created_at",
    montant: config.advancedFilters?.columns?.montant ?? "montant_total",
  };

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [form, setForm] = useState<Row>(() => buildEmpty(config.fields));
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [defaultSources, setDefaultSources] = useState<Record<string, string>>({});

  const { data: rows = [], isLoading } = useQuery({
    queryKey: [config.table, q, statutFilter, advanced, periodeActive ? `${mois} ${annee}` : ""],
    queryFn: async () => {
      const joinCfg = config.advancedFilters?.joins;
      // Identifiants gardés hors de l'état : sinon le filtre restait actif une fois retiré.
      let clientIds: string[] | null = null;
      let commandeIds: string[] | null = null;
      if (joinCfg?.client && (advanced.telephone || advanced.commercial || advanced.ville)) {
        const t = joinCfg.client.table ?? "clients";
        const idField = joinCfg.client.idField ?? "client_id";
        let cq = dynFrom(t).select(idField);
        if (advanced.telephone) cq = cq.ilike("telephone", `%${advanced.telephone}%`);
        if (advanced.commercial) cq = cq.ilike("representant", `%${advanced.commercial}%`);
        if (advanced.ville) cq = cq.ilike("ville", `%${advanced.ville}%`);
        const { data: ids, error: eIds } = await cq.limit(2000);
        if (eIds) throw eIds;
        const values = (ids ?? []).map((r: Row) => r[idField]).filter(Boolean);
        if (values.length === 0) return [];
        clientIds = values;
      }
      if (joinCfg?.commande && advanced.commande) {
        const t = joinCfg.commande.table ?? "commandes";
        const idField = joinCfg.commande.idField ?? "commande_id";
        const refField = joinCfg.commande.refField ?? "reference";
        const { data: ids, error: eIds } = await dynFrom(t)
          .select(idField)
          .ilike(refField, `%${advanced.commande}%`)
          .limit(2000);
        if (eIds) throw eIds;
        const values = (ids ?? []).map((r: Row) => r[idField]).filter(Boolean);
        if (values.length === 0) return [];
        commandeIds = values;
      }

      let query = dynFrom(config.table).select("*");
      if (q && config.searchFields.length) {
        query = query.or(config.searchFields.map((f) => `${f}.ilike.%${pgSafe(q)}%`).join(","));
      }
      if (config.statusFilter && statutFilter !== "all") {
        query = query.eq(config.statusFilter.field, statutFilter);
      }
      if (periodeActive) query = query.ilike(config.periodFilter!.field, `${mois} ${annee}%`);
      if (advanced.reference) query = query.ilike(advCols.reference, `%${advanced.reference}%`);
      if (advanced.client) query = query.ilike(advCols.client, `%${advanced.client}%`);
      if (advanced.telephone && !joinCfg?.client)
        query = query.ilike(advCols.telephone, `%${advanced.telephone}%`);
      if (advanced.commercial && !joinCfg?.client)
        query = query.ilike(advCols.commercial, `%${advanced.commercial}%`);
      if (advanced.ville && !joinCfg?.client)
        query = query.ilike(advCols.ville, `%${advanced.ville}%`);
      if (joinCfg?.client && clientIds) {
        query = query.in(joinCfg.client.fk, clientIds);
      }
      if (joinCfg?.commande && commandeIds) {
        query = query.in(joinCfg.commande.fk, commandeIds);
      }
      if (advanced.dateDu) query = query.gte(advCols.date, advanced.dateDu);
      if (advanced.dateAu) query = query.lte(advCols.date, advanced.dateAu);
      if (advanced.montantMin !== undefined)
        query = query.gte(advCols.montant, advanced.montantMin);
      if (advanced.montantMax !== undefined)
        query = query.lte(advCols.montant, advanced.montantMax);
      query = query
        .order(config.orderField ?? "created_at", { ascending: false })
        .order(config.idField);
      return (await fetchAllPages((from, to) => query.range(from, to))) as Row[];
    },
  });

  const lookupFields = useMemo(
    () => config.fields.filter((f) => f.type === "lookup" && f.lookup),
    [config.fields],
  );

  const { data: lookupData = {} } = useQuery({
    queryKey: ["lookup", config.table, lookupFields.map((f) => f.name).join(",")],
    enabled: open && lookupFields.length > 0,
    queryFn: async () => {
      const result: Record<string, Row[]> = {};
      for (const fd of lookupFields) {
        const lk = fd.lookup!;
        const cols = Array.from(
          new Set([lk.valueField, lk.labelField, ...(lk.extraFields ?? [])]),
        ).join(",");
        let q2 = dynFrom(lk.table).select(cols);
        if (lk.orderBy) q2 = q2.order(lk.orderBy, { ascending: true });
        const { data, error } = await q2.limit(500);
        if (error) throw error;
        result[fd.name] = (data ?? []) as Row[];
      }
      return result;
    },
  });

  const saveMutation = useMutation({
    mutationFn: async ({ input }: { input: Row; keepOpen?: boolean }) => {
      const payload: Row = {};
      for (const fd of config.fields) {
        if (fd.virtual) continue;
        payload[fd.name] = input[fd.name];
      }
      if (editing) {
        const { error } = await dynFrom(config.table)
          .update(payload)
          .eq(config.idField, editing[config.idField]);
        if (error) throw error;
      } else {
        const { error } = await dynFrom(config.table).insert(payload);
        if (error) throw error;
      }
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: [config.table] });
      toast.success(editing ? "Modifié" : "Enregistré");
      if (vars.keepOpen) {
        setEditing(null);
        setForm(buildEmpty(config.fields));
      } else {
        setOpen(false);
      }
    },
    onError: (e: unknown) => toast.error(friendlyError(e, "Erreur")),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await dynFrom(config.table).delete().eq(config.idField, id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [config.table] });
      toast.success("Supprimé");
    },
    onError: (e: unknown) => toast.error(friendlyError(e, "Erreur")),
  });

  async function openNew() {
    setEditing(null);
    setForm(buildEmpty(config.fields));
    setValidationErrors([]);
    setDefaultSources({});
    setOpen(true);
    if (config.computeNewDefaults) {
      try {
        const extra = await config.computeNewDefaults();
        if (extra && typeof extra === "object") {
          const raw = extra as Record<string, unknown>;
          const sources = (raw.__sources as Record<string, string> | undefined) ?? {};
          const values: Record<string, unknown> = { ...raw };
          delete values.__sources;
          setForm((prev) => ({ ...prev, ...values }));
          setDefaultSources(sources);
        }
      } catch (e) {
        console.warn("computeNewDefaults failed", e);
      }
    }
  }

  function openEdit(row: Row) {
    if (config.editHref) {
      navigate({ to: config.editHref(row) });
      return;
    }
    setEditing(row);
    const f: Row = {};
    for (const fd of config.fields) {
      const v = row[fd.name];
      f[fd.name] = fd.type === "number" || fd.type === "money" ? Number(v ?? 0) : (v ?? "");
    }
    setForm(f);
    setValidationErrors([]);
    setDefaultSources({});
    setOpen(true);
  }

  function submit(keepOpen = false) {
    for (const fd of config.fields) {
      if (fd.required && !String(form[fd.name] ?? "").trim()) {
        toast.error(`${fd.label} est requis`);
        return;
      }
    }
    const errs = config.validate?.(form, { isEdit: !!editing }) ?? [];
    if (errs.length > 0) {
      setValidationErrors(errs);
      toast.error(errs[0]);
      return;
    }
    setValidationErrors([]);
    saveMutation.mutate({ input: form, keepOpen });
  }

  function handleExport() {
    exportCsv(
      config.csvName,
      config.columns.map((c) => c.label),
      rows.map((r) =>
        config.columns.map((c) => {
          const v = r[c.name];
          if (c.type === "badge") return optionMeta(c.options, v)?.label ?? v ?? "";
          return v ?? "";
        }),
      ),
    );
  }

  function handleExportPDF() {
    const filtres: string[] = [];
    if (q) filtres.push(`Recherche : ${q}`);
    if (config.statusFilter && statutFilter !== "all") {
      const m = optionMeta(config.statusFilter.options, statutFilter);
      filtres.push(`Statut : ${m?.label ?? statutFilter}`);
    }
    if (periodeActive) filtres.push(`Période : ${mois} ${annee}`);
    filtres.push(...describeFilters(advanced, config.advancedFilters?.labels));
    const isDateCol = (c: (typeof config.columns)[number]) =>
      c.type === "date" || /date|validite|échéance|echeance/i.test(c.name);
    const moneyCols = config.columns.filter((c) => c.type === "money");
    const montantTotal = moneyCols.length
      ? rows.reduce(
          (s, r) => s + moneyCols.reduce((a, c) => a + (Number(r[c.name]) || 0), 0),
          0,
        )
      : null;
    exportListePDF({
      titre: config.pdfExport?.title ?? config.title,
      colonnes: config.columns.map((c) => c.label),
      lignes: rows.map((r) =>
        config.columns.map((c) => {
          const v = r[c.name];
          if (c.type === "money") return formatFCFA(Number(v ?? 0));
          if (c.type === "badge") return optionMeta(c.options, v)?.label ?? v ?? "";
          if (isDateCol(c)) return v ? formatDate(v as string) : "";
          return v ?? "";
        }),
      ),
      filtres,
      recap: [
        { label: "Nombre total de lignes", valeur: String(rows.length) },
        ...(montantTotal != null
          ? [{ label: "Montant total", valeur: formatFCFA(montantTotal) }]
          : []),
      ],
      filename: config.pdfExport?.filename ?? config.csvName,
    });
  }

  return (
    <div className="space-y-6">
      <ListPageHeader
        overline={config.overline ?? "Gestion"}
        title={config.title}
        description={config.subtitle}
        actions={
        <>
          {!config.hideCsvExport && (
            <Button variant="outline" onClick={handleExport} disabled={!rows.length}>
              <Download className="mr-2 h-4 w-4" /> Exporter
            </Button>
          )}
          <Button variant="outline" onClick={handleExportPDF} disabled={!rows.length}>
            <FileDown className="mr-2 h-4 w-4" /> PDF
          </Button>
          {!config.readOnly && (
            <Button onClick={() => (config.newHref ? navigate({ to: config.newHref }) : openNew())}>
              <Plus className="mr-2 h-4 w-4" /> {config.newLabel}
            </Button>
          )}
        </>
        }
      />

      <ListCard>
      <div className="space-y-3 border-b p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Rechercher..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {config.statusFilter && (
          <Select value={statutFilter} onValueChange={setStatutFilter}>
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tous les statuts</SelectItem>
              {config.statusFilter.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {config.periodFilter && (
          <>
            <Select value={mois} onValueChange={setMois}>
              <SelectTrigger className="w-44" aria-label="Mois">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes les périodes</SelectItem>
                {MOIS_FR.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Année"
              className="w-24"
              inputMode="numeric"
              value={annee}
              onChange={(e) => setAnnee(e.target.value.replace(/\D/g, "").slice(0, 4))}
            />
          </>
        )}
      </div>

      {config.advancedFilters && (
        <div>
          <AdvancedSearchBar
            fields={config.advancedFilters.fields}
            labels={config.advancedFilters.labels}
            value={advanced}
            onChange={setAdvanced}
          />
        </div>
      )}

      {(() => {
        const puces: { label: string; clear: () => void }[] = [];
        if (q) puces.push({ label: `Recherche : ${q}`, clear: () => setSearch("") });
        if (config.statusFilter && statutFilter !== "all")
          puces.push({
            label: `Statut : ${optionMeta(config.statusFilter.options, statutFilter)?.label ?? statutFilter}`,
            clear: () => setStatutFilter("all"),
          });
        if (periodeActive) puces.push({ label: `Période : ${mois} ${annee}`, clear: () => setMois("all") });
        describeFilters(advanced, config.advancedFilters?.labels).forEach((label, i) => {
          const key = Object.keys(advanced)[i] as keyof AdvancedFilters | undefined;
          puces.push({
            label,
            clear: () =>
              setAdvanced((a) => {
                const n = { ...a };
                if (key) delete n[key];
                return n;
              }),
          });
        });
        const total = config.summary
          ? rows.reduce((t, r) => t + (Number(r[config.summary!.sumField]) || 0), 0)
          : 0;
        if (!puces.length && !config.summary) return null;
        return (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {puces.map((p) => (
              <Badge key={p.label} variant="secondary" className="gap-1">
                {p.label}
                <button type="button" aria-label={`Retirer ${p.label}`} onClick={p.clear}>
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
            {puces.length > 0 && (
              <Button variant="ghost" size="sm" onClick={resetFiltres}>
                Réinitialiser
              </Button>
            )}
            {config.summary && (
              <span className="ml-auto text-muted-foreground">
                {formatNumber(rows.length)} {config.summary.label} · {config.summary.sumLabel} :{" "}
                <span className="font-medium text-foreground">{formatFCFA(total)}</span>
              </span>
            )}
          </div>
        );
      })()}
      </div>

      <ResourceTable
        config={config}
        rows={rows}
        isLoading={isLoading}
        onEdit={openEdit}
        onDelete={(id) => deleteMutation.mutate(id)}
      />
      </ListCard>

      {!(config.newHref && config.editHref) && (
        <ResourceFormDialog
          open={open}
          onOpenChange={setOpen}
          config={config}
          editing={editing}
          form={form}
          setForm={setForm}
          lookupData={lookupData}
          defaultSources={defaultSources}
          validationErrors={validationErrors}
          isPending={saveMutation.isPending}
          onSubmit={submit}
        />
      )}
    </div>
  );
}
