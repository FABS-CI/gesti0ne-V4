import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { signOutAndRedirect } from "@/lib/auth/logout";
import { codeMfaValide, facteursTotp, lireStatutMfa, oublierStatutMfa } from "@/lib/auth/mfa";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/mfa")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Double authentification — ERP FABS-CI" }],
  }),
  component: MfaPage,
});

type Etat =
  | { mode: "chargement" }
  | { mode: "saisie"; factorId: string }
  | { mode: "activation"; factorId: string; qr: string; secret: string; obligatoire: boolean };

function MfaPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const [etat, setEtat] = useState<Etat>({ mode: "chargement" });
  const [code, setCode] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const demarre = useRef(false);

  useEffect(() => {
    if (demarre.current) return;
    demarre.current = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;
        if (!user) {
          await navigate({ to: "/auth", replace: true });
          return;
        }
        const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (aal?.currentLevel === "aal2") {
          await navigate({ to: "/dashboard", replace: true });
          return;
        }
        const { verifies, nonVerifies } = await facteursTotp();
        if (verifies.length > 0) {
          setEtat({ mode: "saisie", factorId: verifies[0].id });
          return;
        }
        // Activation : on repart d'un facteur neuf (un essai abandonné laisse un
        // facteur non vérifié qui bloquerait l'inscription).
        for (const f of nonVerifies) {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }
        const statut = await lireStatutMfa(user.id);
        const { data: inscrit, error } = await supabase.auth.mfa.enroll({
          factorType: "totp",
          friendlyName: `ERP FABS-CI ${new Date().toISOString().slice(0, 10)}`,
          issuer: "ERP FABS-CI",
        });
        if (error) throw error;
        setEtat({
          mode: "activation",
          factorId: inscrit.id,
          qr: inscrit.totp.qr_code,
          secret: inscrit.totp.secret,
          obligatoire: statut?.obligatoire === true,
        });
      } catch (e) {
        setErreur(friendlyError(e));
      }
    })();
  }, [navigate]);

  async function valider(e?: React.FormEvent) {
    e?.preventDefault();
    if (etat.mode === "chargement") return;
    if (!codeMfaValide(code)) {
      setErreur("Saisissez les 6 chiffres affichés par l'application.");
      return;
    }
    setErreur("");
    setEnvoi(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: etat.factorId,
        code,
      });
      if (error) throw error;
      oublierStatutMfa();
      toast.success(
        etat.mode === "activation" ? "Double authentification activée" : "Code accepté",
      );
      await router.invalidate();
      await navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      setCode("");
      const message = err instanceof Error ? err.message : "";
      setErreur(
        /invalid|expired|code/i.test(message)
          ? "Code incorrect ou expiré. Attendez le code suivant et réessayez."
          : friendlyError(err),
      );
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-lg">Double authentification</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {etat.mode === "chargement" && !erreur && (
            <p className="text-sm text-muted-foreground">Préparation…</p>
          )}

          {etat.mode === "saisie" && (
            <p className="text-sm text-muted-foreground">
              Ouvrez votre application d'authentification (Google Authenticator, Microsoft
              Authenticator…) et saisissez le code à 6 chiffres de « ERP FABS-CI ».
            </p>
          )}

          {etat.mode === "activation" && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {etat.obligatoire
                  ? "L'administrateur a rendu la double authentification obligatoire pour votre compte."
                  : "Activez la double authentification pour protéger votre compte."}
              </p>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>
                  Installez Google Authenticator ou Microsoft Authenticator sur votre téléphone.
                </li>
                <li>
                  Dans l'application, choisissez « Scanner un code QR » et scannez le code
                  ci-dessous.
                </li>
                <li>Saisissez le code à 6 chiffres affiché.</li>
              </ol>
              <div className="flex justify-center rounded-md border bg-white p-3">
                <img src={etat.qr} alt="Code QR à scanner" className="h-44 w-44" />
              </div>
              <p className="text-xs text-muted-foreground">
                Impossible de scanner ? Saisissez cette clé dans l'application :
                <span className="mt-1 block select-all break-all font-mono text-foreground">
                  {etat.secret}
                </span>
              </p>
            </div>
          )}

          {etat.mode !== "chargement" && (
            <form onSubmit={valider} className="space-y-4">
              <div className="flex justify-center">
                <InputOTP
                  maxLength={6}
                  value={code}
                  onChange={setCode}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                >
                  <InputOTPGroup>
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <InputOTPSlot key={i} index={i} />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
              <Button type="submit" className="w-full" disabled={envoi || code.length !== 6}>
                {envoi ? "Vérification…" : etat.mode === "activation" ? "Activer" : "Valider"}
              </Button>
            </form>
          )}

          {erreur && (
            <p role="alert" className="text-sm text-destructive">
              {erreur}
            </p>
          )}

          <div className="border-t pt-4 text-xs text-muted-foreground">
            <p>
              Téléphone perdu ou changé ? Demandez à l'administrateur de réinitialiser votre double
              authentification.
            </p>
            <Button
              variant="link"
              className="h-auto px-0 text-xs"
              onClick={() => {
                oublierStatutMfa();
                signOutAndRedirect();
              }}
            >
              Se déconnecter
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
