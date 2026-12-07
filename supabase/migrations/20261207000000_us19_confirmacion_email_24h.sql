-- US-19 · Registro con confirmación de email y caducidad de 24 horas.
-- Supabase Auth genera/valida el enlace; esta tabla solo controla el perfil pendiente y su limpieza.

CREATE TABLE IF NOT EXISTS public.registro_pendiente_confirmacion (
  id_usuario INTEGER PRIMARY KEY REFERENCES public.usuario(id) ON DELETE CASCADE,
  auth_user_id UUID NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  vence_en TIMESTAMPTZ NOT NULL,
  CONSTRAINT registro_pendiente_confirmacion_vencimiento_check
    CHECK (vence_en > creado_en)
);

CREATE INDEX IF NOT EXISTS idx_registro_pendiente_confirmacion_vencimiento
  ON public.registro_pendiente_confirmacion (vence_en);

ALTER TABLE public.registro_pendiente_confirmacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registro_pendiente_confirmacion FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.registro_pendiente_confirmacion TO service_role;

CREATE OR REPLACE FUNCTION public.crear_usuario_pendiente_confirmacion(
  p_auth_user_id UUID,
  p_nombre VARCHAR,
  p_apellido VARCHAR,
  p_email VARCHAR,
  p_numero_documento VARCHAR,
  p_telefono VARCHAR,
  p_fecha_nacimiento VARCHAR
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuario public.usuario%ROWTYPE;
BEGIN
  IF p_auth_user_id IS NULL OR lower(trim(p_email)) = '' THEN
    RAISE EXCEPTION 'Faltan datos para crear el registro pendiente.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.usuario (
    auth_user_id, nombre, apellido, email, numero_documento, telefono, fecha_nacimiento
  )
  VALUES (
    p_auth_user_id, p_nombre, p_apellido, lower(trim(p_email)),
    p_numero_documento, p_telefono, p_fecha_nacimiento
  )
  RETURNING * INTO v_usuario;

  INSERT INTO public.usuario_x_rol (id_usuario, id_rol)
  VALUES (v_usuario.id, 0);

  INSERT INTO public.registro_pendiente_confirmacion (
    id_usuario, auth_user_id, email, creado_en, vence_en
  )
  VALUES (
    v_usuario.id, p_auth_user_id, v_usuario.email, now(), now() + INTERVAL '24 hours'
  );

  RETURN jsonb_build_object(
    'id', v_usuario.id,
    'nombre', v_usuario.nombre,
    'apellido', v_usuario.apellido,
    'email', v_usuario.email,
    'numero_documento', v_usuario.numero_documento,
    'telefono', v_usuario.telefono,
    'fecha_nacimiento', v_usuario.fecha_nacimiento,
    'vence_en', now() + INTERVAL '24 hours'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crear_usuario_pendiente_confirmacion(
  UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_usuario_pendiente_confirmacion(
  UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR
) TO service_role;

CREATE OR REPLACE FUNCTION public.eliminar_usuario_pendiente_confirmacion(
  p_auth_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id_usuario INTEGER;
BEGIN
  SELECT id_usuario INTO v_id_usuario
  FROM public.registro_pendiente_confirmacion
  WHERE auth_user_id = p_auth_user_id
  FOR UPDATE;

  IF v_id_usuario IS NULL THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.usuario
  WHERE id = v_id_usuario
    AND auth_user_id = p_auth_user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.eliminar_usuario_pendiente_confirmacion(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eliminar_usuario_pendiente_confirmacion(UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.purgar_registros_pendientes_confirmacion_expirados()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_registro RECORD;
  v_eliminados INTEGER := 0;
BEGIN
  FOR v_registro IN
    SELECT pendiente.id_usuario, pendiente.auth_user_id, auth_user.email_confirmed_at
    FROM public.registro_pendiente_confirmacion AS pendiente
    LEFT JOIN auth.users AS auth_user ON auth_user.id = pendiente.auth_user_id
    WHERE pendiente.vence_en <= now()
    ORDER BY pendiente.vence_en
    FOR UPDATE OF pendiente SKIP LOCKED
  LOOP
    BEGIN
      IF v_registro.email_confirmed_at IS NOT NULL THEN
        DELETE FROM public.registro_pendiente_confirmacion
        WHERE id_usuario = v_registro.id_usuario;
        CONTINUE;
      END IF;

      DELETE FROM public.usuario
      WHERE id = v_registro.id_usuario
        AND auth_user_id = v_registro.auth_user_id;

      DELETE FROM auth.users
      WHERE id = v_registro.auth_user_id
        AND email_confirmed_at IS NULL;

      DELETE FROM public.registro_pendiente_confirmacion
      WHERE id_usuario = v_registro.id_usuario;

      v_eliminados := v_eliminados + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No se pudo purgar el registro pendiente usuario_id=%: %',
        v_registro.id_usuario, SQLERRM;
    END;
  END LOOP;

  RETURN v_eliminados;
END;
$$;

REVOKE ALL ON FUNCTION public.purgar_registros_pendientes_confirmacion_expirados()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purgar_registros_pendientes_confirmacion_expirados()
  TO service_role;

-- PostgreSQL administra el vencimiento, independiente de las instancias serverless de Vercel.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'rentar-purgar-registros-no-confirmados';

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'rentar-purgar-registros-no-confirmados',
    '* * * * *',
    'SELECT public.purgar_registros_pendientes_confirmacion_expirados();'
  );
END;
$$;
