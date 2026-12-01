DO $patch$
DECLARE
  v_oid oid;
  v_def text;
  v_commentaire constant text := '-- Product-line allocation is optional; invoice allocations remain authoritative.';
  v_appel constant text := 'PERFORM public.allocate_payment_to_invoice_lines(v_alloc_id);';
BEGIN
  FOR v_oid IN
    SELECT oid FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('enregistrer_paiement', 'enregistrer_paiement_multi')
  LOOP
    v_def := pg_get_functiondef(v_oid);
    IF position(v_appel IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    IF position(v_commentaire IN v_def) = 0 THEN
      RAISE EXCEPTION 'Définition du paiement modifiée : ventilation produit à réexaminer';
    END IF;
    v_def := replace(v_def, v_commentaire, v_appel);
    EXECUTE v_def;
  END LOOP;
END
$patch$;