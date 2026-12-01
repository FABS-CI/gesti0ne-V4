-- Lecture réservée aux comptes actifs créés par un administrateur (profil actif),
-- au lieu de « toute personne connectée » : un compte auto-inscrit sans profil ne lit plus rien.
ALTER POLICY "doc_templates_read" ON public.document_templates USING (public.account_is_active(auth.uid()));
ALTER POLICY "documents_read" ON public.documents USING (public.account_is_active(auth.uid()));
ALTER POLICY "Lecture authentifiée" ON public.document_theme_settings USING (public.account_is_active(auth.uid()));
ALTER POLICY "lecture compteurs" ON public.numerotation_compteurs USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_domains read" ON public.rbac2_domains USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_modules read" ON public.rbac2_modules USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_perm_deps read" ON public.rbac2_perm_deps USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_permissions read" ON public.rbac2_permissions USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_resources read" ON public.rbac2_resources USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_role_parents read" ON public.rbac2_role_parents USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_role_perms read" ON public.rbac2_role_perms USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac2_roles read" ON public.rbac2_roles USING (public.account_is_active(auth.uid()));
ALTER POLICY "seuils_select_auth" ON public.approbation_seuils USING (public.account_is_active(auth.uid()));
ALTER POLICY "categories_produits_read" ON public.categories_produits USING (public.account_is_active(auth.uid()));
ALTER POLICY "gares_read" ON public.gares USING (public.account_is_active(auth.uid()));
ALTER POLICY "auth_read_livreurs" ON public.livreurs USING (public.account_is_active(auth.uid()));
ALTER POLICY "parametres_entreprise_read" ON public.parametres_entreprise USING (public.account_is_active(auth.uid()));
ALTER POLICY "perf_log_insert" ON public.perf_query_log WITH CHECK (public.account_is_active(auth.uid()));
ALTER POLICY "auth_read_preparateurs" ON public.preparateurs USING (public.account_is_active(auth.uid()));
ALTER POLICY "catalogue lisible" ON public.rbac3_actions USING (public.account_is_active(auth.uid()));
ALTER POLICY "rbac3_compat_lecture" ON public.rbac3_compat USING (public.account_is_active(auth.uid()));
ALTER POLICY "catalogue lisible" ON public.rbac3_modules USING (public.account_is_active(auth.uid()));
ALTER POLICY "catalogue lisible" ON public.rbac3_permissions USING (public.account_is_active(auth.uid()));
ALTER POLICY "matrice lisible" ON public.rbac3_role_permissions USING (public.account_is_active(auth.uid()));
ALTER POLICY "roles lisibles" ON public.rbac3_roles USING (public.account_is_active(auth.uid()));
ALTER POLICY "services read" ON public.services USING (public.account_is_active(auth.uid()));
ALTER POLICY "transporteurs_read" ON public.transporteurs USING (public.account_is_active(auth.uid()));
ALTER POLICY "auth_read_vehicules" ON public.vehicules USING (public.account_is_active(auth.uid()));
ALTER POLICY "workflows_def_read" ON public.workflows_definitions USING (public.account_is_active(auth.uid()));
ALTER POLICY "authenticated read product-covers" ON storage.objects
  USING (bucket_id = 'product-covers' AND public.account_is_active(auth.uid()));