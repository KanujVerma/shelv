import type { PersonalDecisionRequest, PersonalDecisionResponse } from '../../contracts/PersonalDecisionService.ts';
import { supabase } from '../supabase.ts';
import { readEdgeErrorCode, type FunctionClient } from './edgeInvoke.ts';
export class PersonalDecisionRemoteError extends Error {readonly code:string;constructor(code:string){super('Personal decision is unavailable');this.code=code;}}
export async function requestPersonalDecision(request:PersonalDecisionRequest,client:FunctionClient|null=supabase):Promise<PersonalDecisionResponse>{
 if(!client)throw new PersonalDecisionRemoteError('DECISION_UNAVAILABLE');const {data,error}=await client.functions.invoke('personal-decision',{body:request});
 if(error)throw new PersonalDecisionRemoteError(await readEdgeErrorCode(error,'DECISION_UNAVAILABLE'));
 if(!data||typeof data!=='object'||Array.isArray(data)||(data as Record<string,unknown>).kind!=='ready'||typeof (data as Record<string,unknown>).ownerId!=='string'||typeof (data as Record<string,unknown>).contextRevision!=='number')throw new PersonalDecisionRemoteError('INVALID_DECISION_RESPONSE');return data as PersonalDecisionResponse;
}
