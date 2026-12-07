import { CreateUsuarioDTO, RolDTO, UsuarioDTO, UpdateUsuarioDTO } from '../dtos';
import { getSupabaseAdmin } from '../config/supabase';

export interface IUsuarioRepository {
  createPending(data: CreateUsuarioDTO): Promise<RegistroPendienteCreado>;
  deletePending(authUserId: string): Promise<void>;
  findByAuthUserId(authUserId: string): Promise<UsuarioDTO | null>;
  getRolesByUsuarioId(usuarioId: number): Promise<RolDTO[]>;
  updateByAuthUserId(authUserId: string, data: UpdateUsuarioDTO): Promise<UsuarioDTO>;
}

export interface RegistroPendienteCreado {
  authUserId: string;
  confirmationLink: string;
  usuario: UsuarioDTO;
  venceEn: string;
}

export class UsuarioRepository implements IUsuarioRepository {
  async findByAuthUserId(authUserId: string): Promise<UsuarioDTO | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('usuario')
      .select('id, nombre, apellido, email, numero_documento, telefono, fecha_nacimiento')
      .eq('auth_user_id', authUserId)
      .maybeSingle();

    if (error) throw error;
    return data as UsuarioDTO | null;
  }
  
  async updateByAuthUserId(
    authUserId: string,
    data: UpdateUsuarioDTO
  ): Promise<UsuarioDTO> {
    const supabase = getSupabaseAdmin();

    // US-21: si cambia el correo, se guarda una copia de lo que había para poder revertir
    // si Supabase Auth rechaza el cambio (los dos lugares tienen que quedar iguales).
    const anterior = data.email !== undefined ? await this.findByAuthUserId(authUserId) : null;

    const { data: usuario, error } = await supabase
      .from('usuario')
      .update(data)
      .eq('auth_user_id', authUserId)
      .select(
        'id, nombre, apellido, email, numero_documento, telefono, fecha_nacimiento'
      )
      .maybeSingle();

    if (error) {
      // 23505 = violación de unicidad. Los campos únicos que se pueden tocar son el DNI y el
      // correo: se responde un mensaje claro (nunca el texto crudo de Postgres) con `codigo`
      // para que el front distinga cada 409 (y el del contrato).
      if (error.code === '23505') {
        const esCorreo = /email/i.test(`${error.message} ${error.details ?? ''}`);
        const err = new Error(
          esCorreo ? 'Ya existe una cuenta con ese correo.' : 'El DNI ya está registrado por otro usuario.'
        );
        (err as any).statusCode = 409;
        (err as any).codigo = esCorreo ? 'EMAIL_DUPLICADO' : 'DNI_DUPLICADO';
        throw err;
      }
      const err = new Error(error.message);
      (err as any).statusCode = 400;
      throw err;
    }

    if (!usuario) {
      const err = new Error('No se encontró el perfil del usuario autenticado.');
      (err as any).statusCode = 404;
      throw err;
    }

    // US-21: el correo también se cambia en Supabase Auth (el de login), ya confirmado: no se
    // manda ningún enlace. El trigger `trg_sincronizar_email_usuario` deja `usuario.email`
    // igual, así que acá no hay nada más que escribir.
    if (data.email !== undefined) {
      const { error: authError } = await supabase.auth.admin.updateUserById(authUserId, {
        email: data.email,
        email_confirm: true
      });

      if (authError) {
        // Se revierten los campos ya guardados para no dejar el perfil a medias.
        if (anterior) {
          const previo: Record<string, unknown> = {};
          for (const campo of Object.keys(data)) {
            previo[campo] = (anterior as unknown as Record<string, unknown>)[campo];
          }
          await supabase.from('usuario').update(previo).eq('auth_user_id', authUserId);
        }

        const duplicado = (authError as { code?: string }).code === 'email_exists';
        const err = new Error(
          duplicado ? 'Ya existe una cuenta con ese correo.' : 'No se pudo actualizar el correo electrónico.'
        );
        (err as any).statusCode = duplicado ? 409 : 400;
        if (duplicado) (err as any).codigo = 'EMAIL_DUPLICADO';
        throw err;
      }
    }

    return usuario as UsuarioDTO;
  }


  async getRolesByUsuarioId(usuarioId: number): Promise<RolDTO[]> {
    const supabase = getSupabaseAdmin();
    const { data: relaciones, error: relacionesError } = await supabase
      .from('usuario_x_rol')
      .select('id_rol')
      .eq('id_usuario', usuarioId);

    if (relacionesError) throw relacionesError;

    const ids = (relaciones ?? []).map(relacion => relacion.id_rol);
    if (ids.length === 0) return [];

    const { data: roles, error: rolesError } = await supabase
      .from('rol')
      .select('id, descripcion')
      .in('id', ids);

    if (rolesError) throw rolesError;
    return (roles ?? []) as RolDTO[];
  }

  async createPending(data: CreateUsuarioDTO): Promise<RegistroPendienteCreado> {
    const supabase = getSupabaseAdmin();
    const webUrl = (process.env.WEB_URL || 'http://localhost:3001').replace(/\/$/, '');
    const { data: authData, error: authError } = await supabase.auth.admin.generateLink({
      type: 'signup',
      email: data.email,
      password: data.contraseña,
      options: {
        redirectTo: `${webUrl}/login`,
        data: {
          nombre: data.nombre,
          apellido: data.apellido,
          numero_documento: data.numero_documento,
          telefono: data.telefono,
          fecha_nacimiento: data.fecha_nacimiento
        }
      }
    });

    if (authError || !authData.user || !authData.properties.action_link) {
      const emailDuplicado = authError?.code === 'email_exists' || authError?.status === 422;
      const error = new Error(
        emailDuplicado ? 'Ya existe una cuenta con ese correo.' : 'No se pudo iniciar el registro.'
      );
      (error as any).statusCode = emailDuplicado ? 409 : 502;
      if (emailDuplicado) (error as any).codigo = 'EMAIL_DUPLICADO';
      throw error;
    }

    const authUserId = authData.user.id;
    const { data: usuarioPendiente, error: usuarioError } = await supabase.rpc(
      'crear_usuario_pendiente_confirmacion',
      {
        p_auth_user_id: authUserId,
        p_nombre: data.nombre,
        p_apellido: data.apellido,
        p_email: data.email,
        p_numero_documento: data.numero_documento,
        p_telefono: data.telefono,
        p_fecha_nacimiento: data.fecha_nacimiento
      }
    );

    if (usuarioError || !usuarioPendiente) {
      const { error: rollbackError } = await supabase.auth.admin.deleteUser(authUserId);
      if (rollbackError) console.error('[US-19] No se pudo revertir la identidad Auth pendiente.');

      const textoError = `${usuarioError?.message ?? ''} ${usuarioError?.details ?? ''}`;
      const dniDuplicado = usuarioError?.code === '23505' && /numero_documento/i.test(textoError);
      const duplicado = usuarioError?.code === '23505';
      const error = new Error(
        dniDuplicado
          ? 'El número de documento ya está registrado.'
          : duplicado
            ? 'Ya existe una cuenta con esos datos.'
            : 'No se pudo guardar el registro pendiente.'
      );
      (error as any).statusCode = duplicado ? 409 : 500;
      if (dniDuplicado) (error as any).codigo = 'DNI_DUPLICADO';
      else if (duplicado) (error as any).codigo = 'EMAIL_DUPLICADO';
      throw error;
    }

    const pendiente = usuarioPendiente as UsuarioDTO & { vence_en: string };
    return {
      authUserId,
      confirmationLink: authData.properties.action_link,
      usuario: {
        id: pendiente.id,
        nombre: pendiente.nombre,
        apellido: pendiente.apellido,
        email: pendiente.email,
        numero_documento: pendiente.numero_documento,
        telefono: pendiente.telefono,
        fecha_nacimiento: pendiente.fecha_nacimiento
      },
      venceEn: pendiente.vence_en
    };
  }

  async deletePending(authUserId: string): Promise<void> {
    const supabase = getSupabaseAdmin();
    const { error: profileError } = await supabase.rpc(
      'eliminar_usuario_pendiente_confirmacion',
      { p_auth_user_id: authUserId }
    );
    const { error: authError } = await supabase.auth.admin.deleteUser(authUserId);

    if (profileError || authError) {
      console.error('[US-19] No se pudo completar la limpieza del registro pendiente.');
      const error = new Error('No se pudo limpiar el registro pendiente.');
      (error as any).statusCode = 500;
      throw error;
    }
  }
}

export const usuarioRepository = new UsuarioRepository();