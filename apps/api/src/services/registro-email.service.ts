import { Resend } from 'resend';
import { crearContenidoConfirmacionRegistro } from '../templates/confirmacion-registro.template';

export interface EnviarConfirmacionRegistro {
  email: string;
  nombre: string;
  confirmationLink: string;
}

export interface IRegistroEmailService {
  enviarConfirmacion(datos: EnviarConfirmacionRegistro): Promise<void>;
}

/** Envía por Resend el enlace de signup generado por Supabase Auth. */
export class RegistroEmailService implements IRegistroEmailService {
  async enviarConfirmacion(datos: EnviarConfirmacionRegistro): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM_EMAIL;

    if (!apiKey || !from) {
      throw new Error('La configuración de Resend está incompleta.');
    }

    const resend = new Resend(apiKey);
    const contenido = crearContenidoConfirmacionRegistro(datos);
    const { error } = await resend.emails.send({
      from,
      to: [datos.email],
      subject: 'Confirmá tu correo electrónico en RentAR',
      html: contenido.html,
      text: contenido.text
    });

    if (error) {
      throw new Error(`Resend no pudo enviar el correo: ${error.message}`);
    }
  }
}

export const registroEmailService = new RegistroEmailService();