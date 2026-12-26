import { readBoundedBytes } from '../concierge-operations/body.ts';

export class PaymentHttpError extends Error {
  readonly status: number;
  constructor(code: string, status: number) { super(code); this.status = status; }
}
export async function paymentBytes(stream: ReadableStream<Uint8Array> | null, maximum: number): Promise<Uint8Array> {
  try {
    return await readBoundedBytes(stream, maximum);
  } catch (error) {
    if (error instanceof Error && error.message === 'too_large') throw new PaymentHttpError('too_large', 413);
    throw new PaymentHttpError('invalid_input', 400);
  }
}
export async function paymentJson(stream: ReadableStream<Uint8Array> | null, maximum = 16384): Promise<unknown> {
  const bytes = await paymentBytes(stream, maximum);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new PaymentHttpError('invalid_input', 400); }
}
