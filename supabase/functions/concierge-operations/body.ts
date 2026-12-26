/** Bounded streaming byte reader shared by request and upstream response boundaries. */
export async function readBoundedBytes(
  stream: ReadableStream<Uint8Array> | null,
  maximum: number,
  options: { allowEmpty?: boolean; cancelOnOverflow?: boolean } = {},
): Promise<Uint8Array> {
  if (!stream) throw new Error('invalid_input');
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) {
        if (options.cancelOnOverflow !== false) await reader.cancel();
        throw new Error('too_large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (options.allowEmpty === false && size === 0) throw new Error('invalid_input');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

/** Bounded streaming JSON decoder shared by the request and upstream response boundary. */
export async function readConciergeJson(stream: ReadableStream<Uint8Array> | null, maximum: number): Promise<unknown> {
  const bytes = await readBoundedBytes(stream, maximum);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('invalid_input'); }
}
