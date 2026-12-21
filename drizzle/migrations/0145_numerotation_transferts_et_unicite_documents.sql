CREATE UNIQUE INDEX IF NOT EXISTS ux_bulletins_paie_reference ON public.bulletins_paie(reference) WHERE reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_tournees_reference ON public.tournees(reference) WHERE reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_transferts_numero ON public.transferts(numero) WHERE numero IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_approvisionnements_reference ON public.approvisionnements(reference) WHERE reference IS NOT NULL;

CREATE OR REPLACE FUNCTION public._transfert_set_numero()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  NEW.numero := public._next_ref('TR', 'public.transferts'::regclass, 'numero');
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public._transfert_set_numero() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS transferts_set_numero ON public.transferts;
CREATE TRIGGER transferts_set_numero BEFORE INSERT ON public.transferts
FOR EACH ROW EXECUTE FUNCTION public._transfert_set_numero();