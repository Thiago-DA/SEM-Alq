import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../../src/config/supabase';
import { UsuarioRepository } from '../../src/repositories/usuario.repository';

jest.mock('../../src/config/supabase', () => ({
  getSupabaseAdmin: jest.fn()
}));

const datosRegistro = {
  nombre: 'Ana',
  apellido: 'Pérez',
  email: 'ana@example.com',
  contraseña: 'Rentar2026',
  confirmar_contraseña: 'Rentar2026',
  telefono: '3511234567',
  numero_documento: '12345678',
  fecha_nacimiento: '1990-01-01',
  acepta_terminos: true
};

describe('UsuarioRepository US-19', () => {
  const generateLink = jest.fn();
  const deleteUser = jest.fn();
  const rpc = jest.fn();
  const supabase = {
    auth: { admin: { generateLink, deleteUser } },
    rpc
  } as unknown as SupabaseClient;
  const repository = new UsuarioRepository();

  beforeEach(() => {
    jest.clearAllMocks();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(supabase);
    process.env.WEB_URL = 'https://rentar.example/';
    generateLink.mockResolvedValue({
      data: {
        user: { id: 'auth-user-42' },
        properties: { action_link: 'https://auth.example.com/verify?token=secret' }
      },
      error: null
    });
    rpc.mockResolvedValue({
      data: {
        id: 42,
        nombre: 'Ana',
        apellido: 'Pérez',
        email: datosRegistro.email,
        numero_documento: datosRegistro.numero_documento,
        telefono: datosRegistro.telefono,
        fecha_nacimiento: datosRegistro.fecha_nacimiento,
        vence_en: '2026-12-08T12:00:00.000Z'
      },
      error: null
    });
    deleteUser.mockResolvedValue({ data: { user: null }, error: null });
  });

  it('genera un link signup y guarda el perfil pendiente en una sola función SQL', async () => {
    const resultado = await repository.createPending(datosRegistro);

    expect(generateLink).toHaveBeenCalledWith({
      type: 'signup',
      email: datosRegistro.email,
      password: datosRegistro.contraseña,
      options: {
        redirectTo: 'https://rentar.example/login',
        data: {
          nombre: datosRegistro.nombre,
          apellido: datosRegistro.apellido,
          numero_documento: datosRegistro.numero_documento,
          telefono: datosRegistro.telefono,
          fecha_nacimiento: datosRegistro.fecha_nacimiento
        }
      }
    });
    expect(rpc).toHaveBeenCalledWith('crear_usuario_pendiente_confirmacion', {
      p_auth_user_id: 'auth-user-42',
      p_nombre: datosRegistro.nombre,
      p_apellido: datosRegistro.apellido,
      p_email: datosRegistro.email,
      p_numero_documento: datosRegistro.numero_documento,
      p_telefono: datosRegistro.telefono,
      p_fecha_nacimiento: datosRegistro.fecha_nacimiento
    });
    expect(resultado).toMatchObject({
      authUserId: 'auth-user-42',
      confirmationLink: 'https://auth.example.com/verify?token=secret',
      venceEn: '2026-12-08T12:00:00.000Z',
      usuario: { id: 42, email: datosRegistro.email }
    });
  });

  it('borra la identidad Auth si falla la creación del perfil pendiente', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key violates uq_usuario_numero_documento',
        details: null
      }
    });

    await expect(repository.createPending(datosRegistro)).rejects.toMatchObject({
      message: 'El número de documento ya está registrado.',
      statusCode: 409,
      codigo: 'DNI_DUPLICADO'
    });
    expect(deleteUser).toHaveBeenCalledWith('auth-user-42');
  });
});