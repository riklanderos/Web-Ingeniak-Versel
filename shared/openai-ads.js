/**
 * Datos del píxel de OpenAI Ads (anuncios en ChatGPT) que comparten el navegador y el servidor:
 * src/components/layout/OpenAIAdsPixel.astro (píxel) y server/openai-capi.js (envío desde el servidor).
 * Ninguno es secreto: el identificador aparece en el código de cualquier sitio que usa el píxel.
 */

/** Identificador del píxel «Ingeniak · ingeniak.mx» (anunciante «Ingeniak Technology LLC»). */
export const OPENAI_PIXEL_ID = 'BwgG34bsbqEfFY2tkDe6g1';

/** Interruptor general. false: el sitio no imprime el píxel y el servidor no manda nada, aunque haya clave. */
export const OPENAI_ADS_ENCENDIDO = true;
