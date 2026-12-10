-- A confirmação de ações aceita a senha da conta logada ou a senha de um superadmin.
-- Pode ser executado de novo.

CREATE OR REPLACE FUNCTION public.verify_my_password(p_password TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_password IS NULL OR length(p_password) = 0 OR length(p_password) > 200 THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = v_uid
      AND COALESCE(u.encrypted_password, '') <> ''
      AND u.encrypted_password = extensions.crypt(p_password, u.encrypted_password)
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.user_roles r ON r.user_id = u.id AND r.role = 'superadmin'
    WHERE COALESCE(u.encrypted_password, '') <> ''
      AND u.encrypted_password = extensions.crypt(p_password, u.encrypted_password)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_my_password(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_my_password(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
