/** Limita bytes leídos, incluso con Content-Length ausente o incorrecto. No registra el cuerpo. */
export async function readWebhookBody(req: Request, maxBytes = 262144): Promise<{ ok: true; body: string } | { ok: false; status: 400 | 413 }> {
  const length = req.headers.get('content-length');
  if (length !== null) {
    if (!/^\d+$/.test(length)) return { ok: false, status: 400 };
    if (Number(length) > maxBytes) return { ok: false, status: 413 };
  }
  if (!req.body) return { ok: true, body: '' };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) {
        try { await reader.cancel(); } catch { /* Ya se rechaza sin procesar el cuerpo. */ }
        return { ok: false, status: 413 };
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { ok: true, body: new TextDecoder().decode(bytes) };
  } catch { return { ok: false, status: 400 }; }
  finally { reader.releaseLock(); }
}
