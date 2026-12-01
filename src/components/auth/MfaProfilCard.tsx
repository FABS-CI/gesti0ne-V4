import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { askConfirm } from "@/components/common/GlobalConfirm";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { facteursTotp, lireStatutMfa, oublierStatutMfa } from "@/lib/auth/mfa";
import { friendlyError } from "@/lib/friendly-error";

/** Section « Double authentification » de la page Profil. */
export function MfaProfilCard({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [envoi, setEnvoi] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["mfa-profil", userId],
    queryFn: async () => {
      const [{ verifies }, statut] = await Promise.all([facteursTotp(), lireStatutMfa(userId)]);
      return { facteur: verifies[0] ?? null, obligatoire: statut?.obligatoire === true };
    },
  });

  async function desactiver() {
    if (!data?.facteur) return;
    const ok = await askConfirm({
      title: "Désactiver la double authentification ?",
      description: "Seul votre mot de passe sera demandé à la connexion.",
      confirmLabel: "Désactiver",
      destructive: true,
    });
    if (!ok) return;
    setEnvoi(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: data.facteur.id });
      if (error) throw error;
      // Le jeton porte encore « aal2 » : on le rafraîchit pour revenir au niveau normal.
      await supabase.auth.refreshSession();
      oublierStatutMfa();
      toast.success("Double authentification désactivée");
      await refetch();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">Double authentification</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {isLoading ? (
          <p className="text-muted-foreground">Chargement…</p>
        ) : data?.facteur ? (
          <>
            <p>
              <span className="font-medium text-foreground">Activée.</span>{" "}
              <span className="text-muted-foreground">
                Un code de votre application vous est demandé à chaque connexion.
              </span>
            </p>
            {data.obligatoire ? (
              <p className="text-muted-foreground">
                Obligatoire pour votre compte : seul l'administrateur peut la réinitialiser
                (changement de téléphone).
              </p>
            ) : (
              <Button variant="outline" onClick={desactiver} disabled={envoi}>
                {envoi ? "Désactivation…" : "Désactiver"}
              </Button>
            )}
          </>
        ) : (
          <>
            <p className="text-muted-foreground">
              Non activée. Avec une application comme Google Authenticator, un code à 6 chiffres
              vous sera demandé en plus du mot de passe.
            </p>
            <Button variant="outline" onClick={() => void navigate({ to: "/mfa" })}>
              Activer
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
