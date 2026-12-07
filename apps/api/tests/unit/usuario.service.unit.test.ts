import { UsuarioDTO } from '../../src/dtos';
import { IUsuarioRepository } from '../../src/repositories/usuario.repository';
import { IContratoRepository } from '../../src/repositories/contrato.repository';
import { IRegistroEmailService } from '../../src/services/registro-email.service';
import { UsuarioService } from '../../src/services/usuario.service';

const usuario: UsuarioDTO = {
  id: 42,
  nombre: 'Ana',
  apellido: 'Pérez',
  email: 'ana@example.com',
  numero_documento: '12345678',
  telefono: '3511234567',
  fecha_nacimiento: '1990-01-01'
};

const registro = {
  authUserId: 'auth-user-42',
  confirmationLink: 'https://auth.example.com/verify?token=secret',
  usuario,
  venceEn: '2026-12-08T12:00:00.000Z'
};

const datosRegistro = {
  nombre: 'Ana',
  apellido: 'Pérez',
  email: ' ANA@EXAMPLE.COM ',
  contraseña: 'Rentar2026',
  confirmar_contraseña: 'Rentar2026',
  telefono: '3511234567',
  numero_documento: '12345678',
  fecha_nacimiento: '1990-01-01',
  acepta_terminos: true
};

describe('UsuarioService US-19', () => {
  let repository: jest.Mocked<Pick<IUsuarioRepository, 'createPending' | 'deletePending'>>;
  let emailService: jest.Mocked<IRegistroEmailService>;
  let service: UsuarioService;

  beforeEach(() => {
    repository = {
      createPending: jest.fn().mockResolvedValue(registro),
      deletePending: jest.fn().mockResolvedValue(undefined)
    };
    emailService = {
      enviarConfirmacion: jest.fn().mockResolvedValue(undefined)
    };
    service = new UsuarioService(
      repository as unknown as IUsuarioRepository,
      {} as IContratoRepository,
      emailService
    );
  });

  it('envía el enlace y devuelve solo el email y su vencimiento', async () => {
    const resultado = await service.registrar(datosRegistro);

    expect(repository.createPending).toHaveBeenCalledWith({
      ...datosRegistro,
      email: 'ana@example.com'
    });
    expect(emailService.enviarConfirmacion).toHaveBeenCalledWith({
      email: usuario.email,
      nombre: usuario.nombre,
      confirmationLink: registro.confirmationLink
    });
    expect(resultado).toEqual({
      email: usuario.email,
      vence_en: registro.venceEn
    });
    expect(repository.deletePending).not.toHaveBeenCalled();
  });

  it('elimina el perfil y la identidad si Resend falla', async () => {
    emailService.enviarConfirmacion.mockRejectedValue(new Error('Error interno del proveedor'));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await service.registrar(datosRegistro);
      throw new Error('Se esperaba que el envío fallara.');
    } catch (error) {
      expect(error).toMatchObject({
        message: 'No pudimos enviar el correo de confirmación. Intentá registrarte nuevamente.',
        statusCode: 502
      });
    } finally {
      errorLog.mockRestore();
    }

    expect(repository.deletePending).toHaveBeenCalledWith(registro.authUserId);
  });
});