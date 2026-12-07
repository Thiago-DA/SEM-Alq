export interface ConfirmacionRegistroEmail {
  nombre: string;
  confirmationLink: string;
}

export interface ContenidoConfirmacionRegistro {
  html: string;
  text: string;
}

function escaparHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Renderiza las versiones HTML y texto del correo de confirmación de US-19. */
export function crearContenidoConfirmacionRegistro(
  datos: ConfirmacionRegistroEmail
): ContenidoConfirmacionRegistro {
  const nombre = escaparHtml(datos.nombre);
  const confirmationLink = escaparHtml(datos.confirmationLink);

  return {
    html: `<!doctype html>
<html lang="es">
  <body style="margin:0;background:#f4f6f5;color:#182522;font-family:Arial,sans-serif;">
    <main style="max-width:560px;margin:32px auto;padding:32px;background:#ffffff;border:1px solid #dfe6e2;border-radius:8px;">
      <p style="margin:0 0 24px;color:#087e68;font-size:14px;font-weight:700;">RentAR</p>
      <h1 style="margin:0 0 16px;font-size:24px;">Confirmá tu correo</h1>
      <p style="font-size:16px;line-height:1.6;">Hola ${nombre}, necesitamos confirmar que esta dirección de correo es tuya.</p>
      <p style="margin:28px 0;">
        <a href="${confirmationLink}" style="display:inline-block;padding:13px 20px;background:#087e68;color:#ffffff;text-decoration:none;border-radius:4px;font-weight:700;">Confirmar correo</a>
      </p>
      <p style="font-size:14px;line-height:1.6;">El enlace vence dentro de 24 horas. Si no creaste esta cuenta, podés ignorar este mensaje.</p>
    </main>
  </body>
</html>`,
    text: `Hola ${datos.nombre},\n\nConfirmá tu correo de RentAR abriendo este enlace:\n${datos.confirmationLink}\n\nEl enlace vence dentro de 24 horas. Si no creaste esta cuenta, podés ignorar este mensaje.`
  };
}