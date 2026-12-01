CREATE OR REPLACE FUNCTION public._tournee_set_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  NEW.reference := public._next_ref('TRN', 'public.tournees'::regclass, 'reference');
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public._tournee_set_reference() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tournees_set_reference ON public.tournees;
CREATE TRIGGER tournees_set_reference BEFORE INSERT ON public.tournees
FOR EACH ROW EXECUTE FUNCTION public._tournee_set_reference();