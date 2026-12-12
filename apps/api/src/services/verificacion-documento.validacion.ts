/**
 * Validación de las fotos del DNI (US-45 Acreditar identidad).
 * Funciones puras: no tocan Storage ni la base.
 */
import type { EnviarIdentidadRequest, FormatoFotoDTO, FotoDniInput } from '../dtos';

export const BUCKET_VERIFICACION = 'documentos-verificacion';
export const MAX_DOCUMENTO_BYTES = 5 * 1024 * 1024;

const FIRMA_JPG = Buffer.from([0xff, 0xd8, 0xff]);
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ARCHIVO_DNI = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png)$/;

function fallar(message: string, statusCode = 400): never {
  throw Object.assign(new Error(message), { statusCode });
}

/** Formato de la foto que se va a subir. Acepta `jpeg` como `jpg`. */
export function validarFormatoFoto(crudo: unknown): FormatoFotoDTO {
  const formato = typeof crudo === 'string' ? crudo.trim().toLowerCase() : '';
  if (formato === 'jpg' || formato === 'jpeg') return 'jpg';
  if (formato === 'png') return 'png';
  return fallar('Las fotos del DNI deben estar en formato JPG o PNG.');
}

/** Ruta nueva para una foto del DNI, dentro de la carpeta del usuario. */
export function nuevaRutaDni(authUserId: string, uuid: string, formato: FormatoFotoDTO): string {
  return `${authUserId}/dni/${uuid}.${formato}`;
}

function validarFoto(crudo: unknown, lado: 'frente' | 'dorso', authUserId: string): FotoDniInput {
  if (typeof crudo !== 'object' || crudo === null || Array.isArray(crudo)) {
    return fallar(`Falta la foto del ${lado} del DNI.`);
  }

  const { path, nombre } = crudo as Record<string, unknown>;
  const prefijo = `${authUserId}/dni/`;

  // La ruta la genera la API: cualquier otra forma (otra carpeta, `..`) se rechaza.
  if (typeof path !== 'string' || !path.startsWith(prefijo) || !ARCHIVO_DNI.test(path.slice(prefijo.length))) {
    return fallar(`La ruta de la foto del ${lado} no es válida.`);
  }

  const nombreLimpio = typeof nombre === 'string' ? (nombre.split(/[\\/]/).pop() ?? '').trim() : '';
  if (!nombreLimpio || nombreLimpio.length > 255) {
    return fallar(`El nombre de la foto del ${lado} es obligatorio (hasta 255 caracteres).`);
  }

  return { path, nombre: nombreLimpio };
}

/** Valida el cuerpo de `POST /verificaciones/identidad`: el frente y el dorso, en archivos distintos. */
export function validarEnvioIdentidad(crudo: unknown, authUserId: string): EnviarIdentidadRequest {
  const { frente, dorso } = (crudo ?? {}) as Record<string, unknown>;
  const envio = {
    frente: validarFoto(frente, 'frente', authUserId),
    dorso: validarFoto(dorso, 'dorso', authUserId),
  };

  if (envio.frente.path === envio.dorso.path) {
    return fallar('El frente y el dorso del DNI deben ser dos fotos distintas.');
  }
  return envio;
}

/**
 * Valida el contenido de una foto ya subida y devuelve su formato real.
 * Se miran los primeros bytes: la extensión y el tipo que declara el navegador no son confiables.
 */
export function validarArchivoFoto(archivo: Buffer, lado: 'frente' | 'dorso'): FormatoFotoDTO {
  if (archivo.length === 0) return fallar(`La foto del ${lado} está vacía.`);
  if (archivo.length > MAX_DOCUMENTO_BYTES) return fallar(`La foto del ${lado} no puede superar los 5 MB.`, 413);
  if (archivo.subarray(0, FIRMA_JPG.length).equals(FIRMA_JPG)) return 'jpg';
  if (archivo.subarray(0, FIRMA_PNG.length).equals(FIRMA_PNG)) return 'png';
  return fallar(`La foto del ${lado} no es una imagen JPG o PNG válida.`);
}
