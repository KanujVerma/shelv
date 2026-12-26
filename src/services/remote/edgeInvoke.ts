export type FunctionClient = {
  functions: {
    invoke: (name: string, options: { body: object }) => Promise<{ data: unknown; error: unknown }>;
  };
};

export async function readEdgeErrorCode(error: unknown, fallback: string): Promise<string> {
  const context = error && typeof error === 'object' ? (error as { context?: Response }).context : undefined;
  if (context && typeof context.clone === 'function') {
    try {
      const body = await context.clone().json();
      if (body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string') {
        return (body as { code: string }).code;
      }
    } catch { /* Retain generic code. */ }
  }
  return fallback;
}

export async function invokeEdgeObject(
  functionName: string,
  body: object,
  client: FunctionClient | null,
  unavailableMessage: string,
): Promise<Record<string, unknown>> {
  if (!client) throw new Error('Supabase client is not configured');
  const { data, error } = await client.functions.invoke(functionName, { body });
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(unavailableMessage);
  }
  return data as Record<string, unknown>;
}
