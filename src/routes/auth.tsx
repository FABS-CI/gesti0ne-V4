import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import fabsLogo from "@/assets/fabs-logo.webp";
import guideBackground from "@/assets/guide-abidjanaise-connexion.webp.asset.json";
import { LoginStyles } from "@/components/auth/LoginStyles";
import { LoginForm } from "@/components/auth/LoginForm";
import { LogoAnimation } from "@/components/auth/LogoAnimation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const APP_VERSION = "1.0.0";
const ADMIN_EMAIL = "informatique@editions-fabsci.net";
import { applyRememberPolicy, initRememberPolicyFromStorage } from "@/lib/auth/remember";
import { signInWithPasswordServer } from "@/lib/auth.functions";
import { LOGO_FABS_WEBP, LOGO_ORIGINAL_TRANSPARENT } from "@/components/auth/logo-sources";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Connexion — ERP FABS-CI" },
      { name: "description", content: "Espace de connexion de l'ERP des Éditions FABS-CI." },
    ],
    links: [
      { rel: "preload", as: "image", href: fabsLogo, fetchPriority: "high" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const signInServer = useServerFn(signInWithPasswordServer);

  const prefetchHotRoutes = () => {
    const hot = ["/dashboard", "/commandes", "/factures"] as const;
    for (const to of hot) {
      router.preloadRoute({ to }).catch(() => {});
    }
  };

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [idleTimeout, setIdleTimeout] = useState(false);
  const [remember, setRemember] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  function isFetchProxyError(err: unknown) {
    const message = err instanceof Error ? err.message : String(err ?? "");
    return /failed to fetch|networkerror|load failed|fetch|auth_client_timeout|timeout|délai/i.test(
      message,
    );
  }

  function withAuthTimeout<T>(promise: Promise<T>, ms = 3500): Promise<T> {
    return new Promise((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        reject(new Error("auth_client_timeout"));
      }, ms);

      promise.then(
        (value) => {
          window.clearTimeout(timeoutId);
          resolve(value);
        },
        (reason) => {
          window.clearTimeout(timeoutId);
          reject(reason);
        },
      );
    });
  }

  useEffect(() => {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has("password") || currentUrl.searchParams.has("email")) {
      currentUrl.searchParams.delete("password");
      currentUrl.searchParams.delete("email");
      window.history.replaceState({}, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
    }
    const reason = new URLSearchParams(window.location.search).get("reason");
    setIdleTimeout(reason === "idle_timeout");
    if (reason === "account_disabled") {
      setError("Votre compte a été désactivé. Contactez l'administrateur.");
    }
    try {
      const saved = localStorage.getItem("auth:remember-email");
      if (saved) {
        setEmail(saved);
        setRemember(true);
      } else if (localStorage.getItem("auth:remember") === "0") {
        setRemember(false);
      }
    } catch {
      /* ignore */
    }
    initRememberPolicyFromStorage();
    void supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (data.session) {
          await navigate({ to: "/dashboard", replace: true });
          return;
        }
        setAuthReady(true);
      })
      .catch((sessionError) => {
        console.warn("[auth] Vérification de session indisponible", sessionError);
        setAuthReady(true);
      });
  }, [navigate]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    // Fallback FormData: browser autofill may set input values without firing
    // React onChange, leaving controlled state empty at submit time.
    const form = e.currentTarget as HTMLFormElement;
    const fd = new FormData(form);
    const emailVal = (email || String(fd.get("email") ?? "")).trim().toLowerCase();
    const passwordVal = password || String(fd.get("password") ?? "");
    if (emailVal) setEmail(emailVal);
    if (passwordVal && passwordVal !== password) setPassword(passwordVal);
    if (!emailVal || !passwordVal) {
      setError("Email et mot de passe requis");
      return;
    }
    setSubmitting(true);
    try {
      let signInData: { user?: { id?: string; email?: string | null } | null } = {};
      try {
        const { data, error } = (await withAuthTimeout(
          supabase.auth.signInWithPassword({
            email: emailVal,
            password: passwordVal,
          }),
        )) as any;
        if (error) throw error;
        signInData = data;
      } catch (err) {
        if (!isFetchProxyError(err)) throw err;
        const fallback = await signInServer({ data: { email: emailVal, password: passwordVal } });
        const { data, error } = await supabase.auth.setSession({
          access_token: fallback.accessToken,
          refresh_token: fallback.refreshToken,
        });
        if (error) throw error;
        signInData = { user: data.user ?? fallback.user };
      }
      try {
        if (remember) {
          localStorage.setItem("auth:remember-email", emailVal);
          localStorage.setItem("auth:remember", "1");
        } else {
          localStorage.removeItem("auth:remember-email");
          localStorage.setItem("auth:remember", "0");
        }
      } catch {
        /* ignore */
      }
      applyRememberPolicy(remember);
      toast.success("Connexion réussie");
      const uid = signInData.user?.id ?? "";
      const who = signInData.user?.email ?? email.trim().toLowerCase();
      const flagKey = `notif-login-sent:${uid}`;
      let loginAlreadyLogged = false;
      try {
        loginAlreadyLogged = sessionStorage.getItem(flagKey) === "1";
        if (uid && !loginAlreadyLogged) sessionStorage.setItem(flagKey, "1");
      } catch {
        /* Le journal serveur reste fonctionnel si le stockage iframe est bloqué. */
      }
      if (uid && !loginAlreadyLogged) {
        void (async () => {
          const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
          const device = /Mobi|Android|iPhone/i.test(ua)
            ? "Mobile"
            : /iPad|Tablet/i.test(ua)
              ? "Tablette"
              : "Ordinateur";
          let ip: string | undefined;
          try {
            const r = await fetch("https://api.ipify.org?format=json", {
              signal: AbortSignal.timeout(2500),
            });
            if (r.ok) ip = (await r.json()).ip ?? undefined;
          } catch {
            /* ignore */
          }
          void device;
          const { error: logErr } = await supabase.rpc("log_user_login", {
            _email: who,
            _ip: ip,
            _ua: ua,
          });
          if (logErr) {
            try {
              sessionStorage.removeItem(flagKey);
            } catch {
              /* ignore */
            }
            console.warn("[auth] log_user_login échoué:", logErr.message);
          } else {
            console.info("[auth] connexion journalisée pour", who);
          }
        })();
      } else {
        console.info("[auth] notif déjà envoyée pour cette session, skip.");
      }
      await router.invalidate();
      // Redirection adaptative : envoyer l'utilisateur vers son dashboard
      // métier le plus pertinent selon ses permissions (H1 audit MEP).
      let landing: string = "/dashboard";
      try {
        const uidForPerm = signInData.user?.id;
        if (uidForPerm) {
          const [{ data: rpcPerms }, { data: roleRow }] = await Promise.all([
            supabase.rpc("list_user_permissions", { _user_id: uidForPerm }),
            supabase.from("rbac2_user_roles").select("role_code").eq("user_id", uidForPerm).eq("role_code", "super_admin").maybeSingle(),
          ]);
          const codes = (rpcPerms ?? []).map((r: { permission_code: string }) => r.permission_code);
          const { pickLandingRoute } = await import("@/lib/dashboard-landing");
          landing = pickLandingRoute(codes, !!roleRow);
        }
      } catch {
        /* fallback silencieux sur /dashboard */
      }
      // TanStack Router valide `to` en littéral : dispatch explicite pour rester typé.
      switch (landing) {
        case "/dashboard-logistique": navigate({ to: "/dashboard-logistique", replace: true }); break;
        case "/paie-dashboard": navigate({ to: "/paie-dashboard", replace: true }); break;
        case "/rh-dashboard": navigate({ to: "/rh-dashboard", replace: true }); break;
        case "/compta-dashboard": navigate({ to: "/compta-dashboard", replace: true }); break;
        default: navigate({ to: "/dashboard", replace: true });
      }

      setTimeout(prefetchHotRoutes, 0);

    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(
        /invalid login credentials/i.test(msg)
          ? "Identifiant ou mot de passe incorrect. Vérifiez vos informations puis réessayez."
          : /email not confirmed/i.test(msg)
            ? "Adresse e-mail non confirmée."
            : msg || "Échec de l'authentification",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!authReady) {
    return (
      <div
        className="login-page-root flex min-h-dvh w-full items-center justify-center bg-background"
        aria-busy="true"
        aria-label="Vérification de la session"
      >
        <LogoAnimation logo={LOGO_FABS_WEBP} rapide className="w-40" />
      </div>
    );
  }

  return (
    <div
      className="login-page-root relative flex min-h-dvh w-full flex-col items-center justify-center bg-background px-4 py-8"
      data-testid="login-page"
    >
      <LoginStyles />
      <img className="login-fond" src={guideBackground.url} width={1317} height={1874} alt="" fetchPriority="high" aria-hidden="true" />
      <div className="login-voile" aria-hidden="true" />
      <div
        data-testid="login-card"
        className="login-card-box w-full max-w-[460px] rounded-[28px] p-8 sm:p-10"
      >
        <div className="login-identite mb-7 flex flex-col items-center text-center">
          <LogoAnimation logo={LOGO_ORIGINAL_TRANSPARENT} signature className="w-full max-w-[270px]" />
          <p className="login-brand mt-5 text-2xl font-semibold tracking-tight">GESTI-ONE</p>
          <p className="mt-1 text-[11px] font-medium tracking-[0.2em] text-muted-foreground">ERP FABS-CI</p>
        </div>
        <h1 className="text-center font-sans text-xl font-semibold tracking-tight text-foreground">Connexion à votre espace</h1>
        <p className="mb-7 mt-2 text-center text-sm text-muted-foreground">Accédez à votre espace GESTI-ONE.</p>

        <LoginForm
          email={email}
          setEmail={setEmail}
          password={password}
          setPassword={setPassword}
          showPwd={showPwd}
          setShowPwd={setShowPwd}
          submitting={submitting}
          error={error}
          idleTimeout={idleTimeout}
          onSubmit={handleSubmit}
          remember={remember}
          setRemember={setRemember}
          authReady={authReady}
        />
        <p className="login-reserve mt-6 border-t pt-5 text-center text-xs text-muted-foreground">Accès réservé aux utilisateurs autorisés</p>
      </div>
      <footer className="login-pied mt-7 rounded-full px-4 py-1.5 text-center text-xs text-muted-foreground">
        <p>
          Besoin d'aide ?{" "}
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                className="cursor-pointer rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Contactez votre administrateur
              </button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Contacter votre administrateur</DialogTitle>
                <DialogDescription>
                  Pour obtenir de l’aide sur GESTI-ONE, écrivez à l’adresse ci-dessous.
                  Indiquez le problème rencontré, sans communiquer votre mot de passe.
                </DialogDescription>
              </DialogHeader>
              <div className="select-text break-all rounded-lg border bg-muted p-3 text-center font-medium">
                {ADMIN_EMAIL}
              </div>
              <p className="text-sm text-muted-foreground">
                Si aucune messagerie ne s’ouvre, copiez cette adresse dans votre messagerie habituelle.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(ADMIN_EMAIL);
                      toast.success("Adresse e-mail copiée");
                    } catch {
                      toast.error("Copie indisponible. Sélectionnez l’adresse affichée pour la copier.");
                    }
                  }}
                >
                  Copier l’adresse
                </Button>
                <Button asChild>
                  <a href={`mailto:${ADMIN_EMAIL}?subject=Assistance%20ERP%20GESTI-one`}>
                    Ouvrir ma messagerie
                  </a>
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          {" · "}Version {APP_VERSION} · © 2026 Éditions FABS-CI
        </p>
      </footer>
    </div>
  );
}
