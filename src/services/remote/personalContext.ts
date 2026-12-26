import type { PersonalContextRequest, PersonalContextSnapshot, PersonalContextWriteResult, PersonalExperiencePage } from '../../contracts/PersonalContext.ts';
import { supabase } from '../supabase.ts';
import { readEdgeErrorCode, type FunctionClient } from './edgeInvoke.ts';
export class PersonalContextRemoteError extends Error {
  readonly code: string;
  constructor(code:string) { super('Personal context is unavailable'); this.code=code; }
}
/** Caller retains request ID and base revision for retries. No owner is accepted from client input. */
export async function requestPersonalContext(request: PersonalContextRequest, client: FunctionClient | null = supabase): Promise<PersonalContextSnapshot | PersonalContextWriteResult | PersonalExperiencePage> {
  if (!client) throw new PersonalContextRemoteError('CONTEXT_UNAVAILABLE');
  const {data,error} = await client.functions.invoke('personal-context',{body:request});
  if (error) throw new PersonalContextRemoteError(await readEdgeErrorCode(error, 'CONTEXT_UNAVAILABLE'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new PersonalContextRemoteError('INVALID_CONTEXT_RESPONSE');
  return data as PersonalContextSnapshot | PersonalContextWriteResult | PersonalExperiencePage;
}
export async function getPersonalContext(client?:FunctionClient):Promise<PersonalContextSnapshot> {
  const value = await requestPersonalContext({operation:'get_context'},client);
  if (!('version' in value) || value.version !== 'personal-context-v1' || !('ownerId' in value) || typeof value.ownerId !== 'string'
    || !('revision' in value) || typeof value.revision !== 'number' || !('experiences' in value) || !Array.isArray(value.experiences)) throw new PersonalContextRemoteError('INVALID_CONTEXT_RESPONSE');
  return value as PersonalContextSnapshot;
}
export async function writePersonalContext(request:Exclude<PersonalContextRequest,{operation:'get_context'|'get_revision'|'get_experiences'}>,client?:FunctionClient):Promise<PersonalContextWriteResult> {
  const value=await requestPersonalContext(request,client);
  if (!('replayed' in value) || typeof value.replayed !== 'boolean' || !('revision' in value) || !value.revision || typeof value.revision !== 'object') throw new PersonalContextRemoteError('INVALID_CONTEXT_RESPONSE');
  return value as PersonalContextWriteResult;
}
