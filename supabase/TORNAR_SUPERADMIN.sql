-- ============================================================================
-- Torna dyonecacau@gmail.com superadmin da plataforma.
--
-- 1) Crie / entre nessa conta pelo app pelo menos uma vez (para existir em auth.users).
-- 2) Cole este script no SQL Editor do Supabase e clique em Run.
-- 3) Saia e entre de novo no app (ou recarregue) para o menu Superadmin aparecer.
-- ============================================================================

INSERT INTO public.user_roles (user_id, role)
SELECT id, 'superadmin'
FROM auth.users
WHERE lower(email) = lower('dyonecacau@gmail.com')
ON CONFLICT (user_id, role) DO NOTHING;

-- Confirmação: deve listar a linha com role = superadmin.
SELECT u.email, r.role, r.user_id
FROM auth.users u
JOIN public.user_roles r ON r.user_id = u.id
WHERE lower(u.email) = lower('dyonecacau@gmail.com');
