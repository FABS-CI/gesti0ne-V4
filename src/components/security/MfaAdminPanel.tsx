import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { askConfirm } from "@/components/common/GlobalConfirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { friendlyError } from "@/lib/friendly-error";
import {
  mfaAdminListe,
  mfaAdminObligatoire,
  mfaAdminReinitialiser,
  type LigneMfaAdmin,
} from "@/lib/mfa-admin.functions";

const CLE = ["security", "mfa-admin"] as const;

/** Double authentification : case « obligatoire » et réinitialisation, par utilisateur. */
export function MfaAdminPanel() {
  const queryClient = useQueryClient();
  const liste = useServerFn(mfaAdminListe);
  const obligatoire = useServerFn(mfaAdminObligatoire);
  const reinitialiser = useServerFn(mfaAdminReinitialiser);
  const [filtre, setFiltre] = useState("");
  const [enCours, setEnCours] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: CLE,
    queryFn: () => liste(),
    staleTime: 30_000,
  });

  const lignes = useMemo(() => {
    const f = filtre.trim().toLowerCase();
    if (!f) return data ?? [];
    return (data ?? []).filter((l) =>
      `${l.nom_complet ?? ""} ${l.email ?? ""}`.toLowerCase().includes(f),
    );
  }, [data, filtre]);

  async function basculer(l: LigneMfaAdmin, valeur: boolean) {
    setEnCours(l.id);
    try {
      await obligatoire({ data: { user_id: l.id, obligatoire: valeur } });
      toast.success(
        valeur
          ? `MFA obligatoire pour ${l.nom_complet ?? l.email ?? "cet utilisateur"}`
          : "MFA n'est plus obligatoire",
      );
      await queryClient.invalidateQueries({ queryKey: CLE });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setEnCours(null);
    }
  }

  async function remettreAZero(l: LigneMfaAdmin) {
    const nom = l.nom_complet ?? l.email ?? "cet utilisateur";
    const ok = await askConfirm({
      title: `Réinitialiser la double authentification de ${nom} ?`,
      description:
        "Son application ne sera plus reconnue. " +
        (l.obligatoire
          ? "À sa prochaine connexion, il devra scanner un nouveau code QR."
          : "Il pourra la réactiver depuis son profil."),
      confirmLabel: "Réinitialiser",
      destructive: true,
    });
    if (!ok) return;
    setEnCours(l.id);
    try {
      await reinitialiser({ data: { user_id: l.id } });
      toast.success(`Double authentification réinitialisée pour ${nom}`);
      await queryClient.invalidateQueries({ queryKey: CLE });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setEnCours(null);
    }
  }

  const nbObligatoires = (data ?? []).filter((l) => l.obligatoire).length;
  const nbActives = (data ?? []).filter((l) => l.active).length;

  return (
    <Card>
      <CardHeader className="space-y-1 pb-2">
        <CardTitle className="text-base">Double authentification (MFA)</CardTitle>
        <p className="text-sm text-muted-foreground">
          Cochez « Obligatoire » pour imposer un code à 6 chiffres (Google Authenticator, Microsoft
          Authenticator…) à la connexion. Activée : {nbActives} · Obligatoire : {nbObligatoires}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <p className="text-sm text-destructive">{friendlyError(error)}</p>
        ) : (
          <>
            <Input
              placeholder="Rechercher un utilisateur"
              value={filtre}
              onChange={(e) => setFiltre(e.target.value)}
              className="max-w-xs"
            />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Utilisateur</TableHead>
                  <TableHead>État</TableHead>
                  <TableHead>Obligatoire</TableHead>
                  <TableHead className="text-right">Téléphone perdu</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted-foreground">
                      Chargement…
                    </TableCell>
                  </TableRow>
                ) : lignes.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted-foreground">
                      Aucun utilisateur
                    </TableCell>
                  </TableRow>
                ) : (
                  lignes.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <div className="font-medium">{l.nom_complet ?? "—"}</div>
                        <div className="text-xs text-muted-foreground">{l.email ?? ""}</div>
                      </TableCell>
                      <TableCell>
                        {l.active ? (
                          <Badge variant="secondary">Activée</Badge>
                        ) : l.obligatoire ? (
                          <Badge variant="outline">À activer à la connexion</Badge>
                        ) : (
                          <span className="text-sm text-muted-foreground">Non activée</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={l.obligatoire}
                          disabled={enCours === l.id}
                          onCheckedChange={(v) => void basculer(l, v)}
                          aria-label={`MFA obligatoire pour ${l.nom_complet ?? l.email ?? ""}`}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!l.active || enCours === l.id}
                          onClick={() => void remettreAZero(l)}
                        >
                          Réinitialiser
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
