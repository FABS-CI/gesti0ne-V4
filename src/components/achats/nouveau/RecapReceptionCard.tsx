// Récapitulatif de réception du formulaire : totaux calculés à partir des lignes.
import { etatReception, ETAT_RECEPTION_LABEL } from "@/lib/appro-suivi";
import { formatNumber } from "@/lib/format";

export type RecapTotaux = {
  commandee: number;
  dejaRecue: number;
  recueAujourdhui: number;
};

const nf = (n: number) => formatNumber(n);

export function RecapReceptionCard({
  totaux,
  titre = "3. Récapitulatif de réception",
}: {
  totaux: RecapTotaux;
  titre?: string;
}) {
  const reste = totaux.commandee - totaux.dejaRecue - totaux.recueAujourdhui;
  const etat = etatReception(totaux.commandee, totaux.dejaRecue + totaux.recueAujourdhui);
  const lignes: Array<[string, number, string?]> = [
    ["Quantité totale commandée", totaux.commandee],
    ["Quantité déjà reçue", totaux.dejaRecue, "text-muted-foreground"],
    ["Quantité reçue aujourd'hui", totaux.recueAujourdhui, "text-primary"],
    ["Quantité restante à recevoir", Math.max(reste, 0)],
  ];
  return (
    <section className="rounded-md border bg-card p-5">
      <h2 className="mb-3 text-lg font-semibold">{titre}</h2>
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <dl className="divide-y rounded-md border">
          {lignes.map(([label, valeur, classe]) => (
            <div key={label} className="flex items-center justify-between px-4 py-2 text-sm">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={`text-base font-bold tabular-nums ${classe ?? ""}`}>{nf(valeur)}</dd>
            </div>
          ))}
        </dl>
        <div className="flex min-w-48 flex-col justify-center rounded-md border bg-muted/40 px-5 py-3">
          <span className="text-xs font-semibold uppercase text-muted-foreground">
            État de réception
          </span>
          <span
            className={`text-xl font-bold ${reste < 0 ? "text-destructive" : etat === "complete" ? "text-success" : ""}`}
          >
            {reste < 0
              ? "Dépassement"
              : etat === "en_attente"
                ? "Aucune quantité"
                : etat
                  ? `Réception ${ETAT_RECEPTION_LABEL[etat].toLowerCase()}`
                  : "—"}
          </span>
        </div>
      </div>
    </section>
  );
}
