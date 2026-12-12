-- US-45 Acreditar identidad: enviar las fotos del DNI a revisión
--
-- Registra los dos documentos, crea la verificación o reabre la que ya existe, y pasa la identidad del
-- usuario a 'pendiente', todo en una transacción. La usan el primer envío y los reenvíos.
--
--   p_documentos: [{ tipo, storage_path, nombre_original, formato, tamano_bytes, sha256 }], con un
--                 'dni_frente' y un 'dni_dorso'. La API ya validó el contenido de los archivos.
--
-- Devuelve { success, statusCode, codigo?, message, rutas_reemplazadas }. `rutas_reemplazadas` son las
-- fotos del envío anterior, para que la API las borre de Storage.
CREATE OR REPLACE FUNCTION public.enviar_verificacion_identidad(
    p_id_usuario INTEGER,
    p_documentos JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_usuario public.usuario%ROWTYPE;
    v_id_verificacion BIGINT;
    v_es_reenvio BOOLEAN;
    v_rutas_anteriores TEXT[];
BEGIN
    -- Se bloquea el usuario: dos envíos simultáneos no pueden pasar los dos.
    SELECT * INTO v_usuario
    FROM public.usuario
    WHERE id = p_id_usuario
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', FALSE, 'statusCode', 404,
            'message', 'No se encontró el perfil del usuario autenticado.'
        );
    END IF;

    IF v_usuario.estado_verificacion = 'pendiente' THEN
        RETURN jsonb_build_object(
            'success', FALSE, 'statusCode', 409, 'codigo', 'IDENTIDAD_EN_REVISION',
            'message', 'Tu identidad ya está en revisión.'
        );
    END IF;

    IF v_usuario.estado_verificacion = 'aprobada' THEN
        RETURN jsonb_build_object(
            'success', FALSE, 'statusCode', 409, 'codigo', 'IDENTIDAD_YA_ACREDITADA',
            'message', 'Tu identidad ya está acreditada.'
        );
    END IF;

    -- Sin estos datos el administrador no tiene contra qué comparar las fotos.
    IF btrim(COALESCE(v_usuario.nombre, '')) = ''
       OR btrim(COALESCE(v_usuario.apellido, '')) = ''
       OR btrim(COALESCE(v_usuario.numero_documento, '')) = '' THEN
        RETURN jsonb_build_object(
            'success', FALSE, 'statusCode', 409, 'codigo', 'PERFIL_INCOMPLETO',
            'message', 'Completá tu nombre, apellido y DNI en Mi perfil antes de cargar las fotos.'
        );
    END IF;

    SELECT id INTO v_id_verificacion
    FROM public.verificacion
    WHERE id_usuario = p_id_usuario AND tipo = 'identidad'
    FOR UPDATE;
    v_es_reenvio := FOUND;

    IF v_es_reenvio THEN
        -- Se reabre la misma. El motivo, el revisor y la fecha del último rechazo se conservan para
        -- que el administrador los vea (US-46).
        UPDATE public.verificacion
        SET estado = 'pendiente',
            cantidad_envios = cantidad_envios + 1,
            fecha_envio = now()
        WHERE id = v_id_verificacion;

        WITH borrados AS (
            DELETE FROM public.verificacion_documento
            WHERE id_verificacion = v_id_verificacion
            RETURNING storage_path
        )
        SELECT array_agg(storage_path) INTO v_rutas_anteriores FROM borrados;
    ELSE
        INSERT INTO public.verificacion (tipo, id_usuario)
        VALUES ('identidad', p_id_usuario)
        RETURNING id INTO v_id_verificacion;
    END IF;

    INSERT INTO public.verificacion_documento (
        id_verificacion, tipo, storage_path, nombre_original, formato, tamano_bytes, sha256
    )
    SELECT v_id_verificacion, d.tipo, d.storage_path, d.nombre_original, d.formato, d.tamano_bytes, d.sha256
    FROM jsonb_to_recordset(p_documentos) AS d(
        tipo TEXT, storage_path TEXT, nombre_original TEXT, formato TEXT, tamano_bytes INTEGER, sha256 TEXT
    );

    -- El índice único ya impide repetir un lado: con dos filas de DNI, están el frente y el dorso.
    IF (
        SELECT count(*) FROM public.verificacion_documento
        WHERE id_verificacion = v_id_verificacion AND tipo IN ('dni_frente', 'dni_dorso')
    ) <> 2 OR jsonb_array_length(p_documentos) <> 2 THEN
        RAISE EXCEPTION 'Se deben enviar el frente y el dorso del DNI.' USING ERRCODE = '23514';
    END IF;

    UPDATE public.usuario SET estado_verificacion = 'pendiente' WHERE id = p_id_usuario;

    RETURN jsonb_build_object(
        'success', TRUE,
        'statusCode', CASE WHEN v_es_reenvio THEN 200 ELSE 201 END,
        'message', 'Recibimos las fotos de tu DNI. Un administrador las va a revisar.',
        -- Si se reenvía una foto que ya estaba, su archivo no se borra.
        'rutas_reemplazadas', COALESCE((
            SELECT jsonb_agg(r.ruta)
            FROM unnest(v_rutas_anteriores) AS r(ruta)
            WHERE NOT EXISTS (
                SELECT 1 FROM public.verificacion_documento vd WHERE vd.storage_path = r.ruta
            )
        ), '[]'::JSONB)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.enviar_verificacion_identidad(INTEGER, JSONB)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enviar_verificacion_identidad(INTEGER, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';
