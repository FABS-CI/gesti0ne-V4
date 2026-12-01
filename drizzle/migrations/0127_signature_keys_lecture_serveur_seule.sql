-- La vérification QR lit les clés uniquement côté serveur (rôle service, hors RLS) :
-- la règle de lecture ouverte à tous n'est plus nécessaire.
DROP POLICY IF EXISTS "signature_keys_public_read" ON public.signature_keys;
REVOKE ALL ON public.signature_keys FROM anon, authenticated;