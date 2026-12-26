import type {Usage} from './ConciergePresentation.ts';
import {exactKeys,readArray,readDate,readIdentifier,readInteger,readObject,readText,readUuid,requireValue} from './ConciergePortalValidation.ts';
import {readPresentationShape,readPresentationUrl,stepShape} from './ConciergePresentationValidation.ts';
export type ReturnPolicy={checkedOn:string;url:string;summary:string;openedAllowed:boolean|null;finalSale:boolean;returnBy:string|null;shipBy:string|null;returnCostCents:number};
export type ServicePayloads={
 record_review:{channel:'text'|'call'|'video'|'in_person';occurredOn:string;summary:string;reportedUse:string;decision:string;nextReviewOn:string|null;privateNote:string};
 save_instruction_draft:{slot:string;productId:string;planVersion:number;baseInstructionVersion:number;usage:Usage;reason:string;reviewId:string|null;effectiveOn:string};
 publish_instruction_revision:{draftId:string};
 record_purchase:{quoteId:string|null;recommendationId:string|null;retailer:string;seller:string;productId:string;productName:string;quantity:number;unitPriceCents:number;taxCents:number;shippingCents:number;purchasedOn:string;deliveredOn:string|null;policy:ReturnPolicy;orderReference:string;receiptReference:string;termsDisclosed:true};
 request_return:{purchaseId:string;quantity:number;reason:string;condition:'unopened'|'opened'|'used'|'damaged'};
 record_return_event:{returnId:string;status:ReturnStatus;note:string;expectedRefundCents:number|null;retailerRefundCents:number|null;clientRepaidCents:number|null;privateReference:string;policyCheckedOn:string|null};
 cancel_service:{kind:'period_end'|'early_departure';supportEndsOn:string;reason:string;confirmedWithClient:true};
};
export const serviceActions=['record_review','save_instruction_draft','publish_instruction_revision','record_purchase','request_return','record_return_event','cancel_service'] as const;
export type ServiceAction=keyof ServicePayloads;
export type ServiceWriteCommand={[A in ServiceAction]:{action:A;requestId:string;expectedRevision:number}&(A extends 'request_return'?Record<never,never>:{clientId:string})&ServicePayloads[A]}[ServiceAction];
export type ServiceCommand=ServiceWriteCommand|{action:'service_client_read'}|{action:'service_advisor_read';clientId:string};
export type ServiceWriteRpc={name:'concierge_service_write';args:{p_client_id:string;p_action:ServiceAction;p_expected_revision:number;p_request_id:string;p_payload:ServicePayloads[ServiceAction]}};
export type ServiceRpc=ServiceWriteRpc|{name:'concierge_service_client_view';args:Record<string,never>}|{name:'concierge_service_advisor_view';args:{p_client_id:string}};
export type ReturnStatus='requested'|'reviewing'|'authorized'|'declined'|'awaiting_return'|'in_transit'|'retailer_reviewing'|'retailer_funds_received'|'client_repaid';
const statuses:ReturnStatus[]=['requested','reviewing','authorized','declined','awaiting_return','in_transit','retailer_reviewing','retailer_funds_received','client_repaid'];
export type ServiceReview=Omit<ServicePayloads['record_review'],'privateNote'>&{id:string;authorId:string;authorLabel:string;recordedAt:string};
export type InstructionRevision=Omit<ServicePayloads['save_instruction_draft'],'baseInstructionVersion'>&{id:string;version:number;source:{kind:'baseline'|'activation';publicationVersion:number;recommendationId:string|null};originalStartedOn:string|null;authorId:string;createdAt:string};
export type ServicePurchase=Omit<ServicePayloads['record_purchase'],'orderReference'|'receiptReference'|'termsDisclosed'>&{id:string;recordedAt:string;recordedBy:string};
export type ReturnEvent=Omit<ServicePayloads['record_return_event'],'returnId'|'privateReference'>&{id:string;recordedAt:string;actorId:string};
export type ServiceReturn=ServicePayloads['request_return']&{id:string;status:ReturnStatus;requestedAt:string;events:ReturnEvent[]};
export type ServiceCancellation=Omit<ServicePayloads['cancel_service'],'confirmedWithClient'>&{id:string;recordedAt:string;recordedBy:string};
export type ServiceView={revision:number;reviews:ServiceReview[];instructions:InstructionRevision[];purchases:ServicePurchase[];returns:ServiceReturn[];cancellation:ServiceCancellation|null};
const nullable=<T>(value:unknown,read:(v:unknown)=>T):T|null=>value===null?null:read(value);
const text=(v:unknown,max=4000,empty=false)=>{const s=readText(v,max,empty);requireValue(!s.includes('\u0000'));return s;};
const stamp=(v:unknown)=>{const s=text(v,60);requireValue(Number.isFinite(Date.parse(s)));return s;};
const cents=(v:unknown)=>readInteger(v,0,100000000);
const member=<T extends string>(v:unknown,values:readonly T[]):T=>{requireValue(values.includes(v as T));return v as T;};
export function readServiceUsage(value:unknown):Usage{return readPresentationShape(value,stepShape.fields!.usage) as Usage;}
export function readReturnPolicy(value:unknown):ReturnPolicy{const v=readObject(value);exactKeys(v,['checkedOn','url','summary','openedAllowed','finalSale','returnBy','shipBy','returnCostCents']);requireValue(v.openedAllowed===null||typeof v.openedAllowed==='boolean');requireValue(typeof v.finalSale==='boolean');return {checkedOn:readDate(v.checkedOn),url:readPresentationUrl(v.url),summary:text(v.summary,2000),openedAllowed:v.openedAllowed as boolean|null,finalSale:v.finalSale as boolean,returnBy:nullable(v.returnBy,readDate),shipBy:nullable(v.shipBy,readDate),returnCostCents:cents(v.returnCostCents)};}
/** Fixed request schemas: authority and recorded timestamps cannot be submitted. */
export function buildServiceRpc(value:unknown,owner:string):ServiceRpc|null{
 const b=readObject(value);if(b.action==='service_client_read'){exactKeys(b,['action']);return {name:'concierge_service_client_view',args:{}};}if(b.action==='service_advisor_read'){exactKeys(b,['action','clientId']);return {name:'concierge_service_advisor_view',args:{p_client_id:readUuid(b.clientId)}};}
 if(!serviceActions.includes(b.action as ServiceAction))return null;
 const action=b.action as ServiceAction,advisor=action!=='request_return',common=['action','requestId','expectedRevision',...(advisor?['clientId']:[])];let payload:ServicePayloads[ServiceAction];
 const fields=(names:string[])=>exactKeys(b,[...common,...names]);
 switch(action){
 case 'record_review':fields(['channel','occurredOn','summary','reportedUse','decision','nextReviewOn','privateNote']);payload={channel:member(b.channel,['text','call','video','in_person']),occurredOn:readDate(b.occurredOn),summary:text(b.summary),reportedUse:text(b.reportedUse),decision:text(b.decision),nextReviewOn:nullable(b.nextReviewOn,readDate),privateNote:text(b.privateNote,4000,true)};break;
 case 'save_instruction_draft':fields(['slot','productId','planVersion','baseInstructionVersion','usage','reason','reviewId','effectiveOn']);payload={slot:readIdentifier(b.slot),productId:readIdentifier(b.productId),planVersion:readInteger(b.planVersion,1),baseInstructionVersion:readInteger(b.baseInstructionVersion),usage:readServiceUsage(b.usage),reason:text(b.reason),reviewId:nullable(b.reviewId,readUuid),effectiveOn:readDate(b.effectiveOn)};break;
 case 'publish_instruction_revision':fields(['draftId']);payload={draftId:readUuid(b.draftId)};break;
 case 'record_purchase':fields(['quoteId','recommendationId','retailer','seller','productId','productName','quantity','unitPriceCents','taxCents','shippingCents','purchasedOn','deliveredOn','policy','orderReference','receiptReference','termsDisclosed']);requireValue(b.termsDisclosed===true);payload={quoteId:nullable(b.quoteId,readUuid),recommendationId:nullable(b.recommendationId,readIdentifier),retailer:text(b.retailer,200),seller:text(b.seller,200),productId:readIdentifier(b.productId),productName:text(b.productName,200),quantity:readInteger(b.quantity,1,100),unitPriceCents:readInteger(b.unitPriceCents,1,100000000),taxCents:cents(b.taxCents),shippingCents:cents(b.shippingCents),purchasedOn:readDate(b.purchasedOn),deliveredOn:nullable(b.deliveredOn,readDate),policy:readReturnPolicy(b.policy),orderReference:text(b.orderReference,1000),receiptReference:text(b.receiptReference,1000),termsDisclosed:true};break;
 case 'request_return':fields(['purchaseId','quantity','reason','condition']);payload={purchaseId:readUuid(b.purchaseId),quantity:readInteger(b.quantity,1,100),reason:text(b.reason,2000),condition:member(b.condition,['unopened','opened','used','damaged'])};break;
 case 'record_return_event':fields(['returnId','status','note','expectedRefundCents','retailerRefundCents','clientRepaidCents','privateReference','policyCheckedOn']);payload={returnId:readUuid(b.returnId),status:member(b.status,statuses),note:text(b.note,4000),expectedRefundCents:nullable(b.expectedRefundCents,cents),retailerRefundCents:nullable(b.retailerRefundCents,cents),clientRepaidCents:nullable(b.clientRepaidCents,cents),privateReference:text(b.privateReference,1000,true),policyCheckedOn:nullable(b.policyCheckedOn,readDate)};break;
 case 'cancel_service':fields(['kind','supportEndsOn','reason','confirmedWithClient']);requireValue(b.confirmedWithClient===true);payload={kind:member(b.kind,['period_end','early_departure']),supportEndsOn:readDate(b.supportEndsOn),reason:text(b.reason,2000),confirmedWithClient:true};break;
 }
 return {name:'concierge_service_write',args:{p_client_id:advisor?readUuid(b.clientId):readUuid(owner),p_action:action,p_expected_revision:readInteger(b.expectedRevision),p_request_id:readUuid(b.requestId),p_payload:payload}};
}
export function readInstructionRevision(input:unknown):InstructionRevision{const v=readObject(input),s=readObject(v.source);return {id:readUuid(v.id),version:readInteger(v.version,1),slot:readIdentifier(v.slot),productId:readIdentifier(v.productId),planVersion:readInteger(v.planVersion,1),usage:readServiceUsage(v.usage),reason:text(v.reason),reviewId:nullable(v.reviewId,readUuid),effectiveOn:readDate(v.effectiveOn),source:{kind:member(s.kind,['baseline','activation']),publicationVersion:readInteger(s.publicationVersion,1),recommendationId:nullable(s.recommendationId,readIdentifier)},originalStartedOn:nullable(v.originalStartedOn,readDate),authorId:readUuid(v.authorId),createdAt:stamp(v.createdAt)};}
type AdvisorServiceView=ServiceView&{
 privateNotes?:Array<{reviewId:string;note:string}>;
 instructionDrafts?:Array<{draftId:string;baseInstructionVersion:number}&InstructionRevision>;
 privatePurchases?:Array<{purchaseId:string;orderReference:string;receiptReference:string}>;
 privateReturnEvents?:Array<{eventId:string;reference:string}>;
};
export function mapServiceView(input:unknown,advisor=false):AdvisorServiceView{
 const v=readObject(input);
 const reviews=readArray(v.reviews).map(input=>{const r=readObject(input);return {id:readUuid(r.id),channel:member(r.channel,['text','call','video','in_person']),occurredOn:readDate(r.occurredOn),summary:text(r.summary),reportedUse:text(r.reportedUse),decision:text(r.decision),nextReviewOn:nullable(r.nextReviewOn,readDate),authorId:readUuid(r.authorId),authorLabel:text(r.authorLabel,200),recordedAt:stamp(r.recordedAt)};});
 const purchases=readArray(v.purchases).map(input=>{const p=readObject(input);return {id:readUuid(p.id),quoteId:nullable(p.quoteId,readUuid),recommendationId:nullable(p.recommendationId,readIdentifier),retailer:text(p.retailer,200),seller:text(p.seller,200),productId:readIdentifier(p.productId),productName:text(p.productName,200),quantity:readInteger(p.quantity,1,100),unitPriceCents:cents(p.unitPriceCents),taxCents:cents(p.taxCents),shippingCents:cents(p.shippingCents),purchasedOn:readDate(p.purchasedOn),deliveredOn:nullable(p.deliveredOn,readDate),policy:readReturnPolicy(p.policy),recordedAt:stamp(p.recordedAt),recordedBy:readUuid(p.recordedBy)};});
 const returns=readArray(v.returns).map(input=>{const r=readObject(input);return {id:readUuid(r.id),purchaseId:readUuid(r.purchaseId),quantity:readInteger(r.quantity,1,100),reason:text(r.reason,2000),condition:member(r.condition,['unopened','opened','used','damaged']),status:member(r.status,statuses),requestedAt:stamp(r.requestedAt),events:readArray(r.events).map(input=>{const e=readObject(input);return {id:readUuid(e.id),status:member(e.status,statuses),note:text(e.note),expectedRefundCents:nullable(e.expectedRefundCents,cents),retailerRefundCents:nullable(e.retailerRefundCents,cents),clientRepaidCents:nullable(e.clientRepaidCents,cents),policyCheckedOn:nullable(e.policyCheckedOn,readDate),actorId:readUuid(e.actorId),recordedAt:stamp(e.recordedAt)};})};});
 const cancellation=v.cancellation===null?null:(()=>{const c=readObject(v.cancellation);return {id:readUuid(c.id),kind:member(c.kind,['period_end','early_departure']),supportEndsOn:readDate(c.supportEndsOn),reason:text(c.reason,2000),recordedBy:readUuid(c.recordedBy),recordedAt:stamp(c.recordedAt)};})();
 const result:AdvisorServiceView={revision:readInteger(v.revision),reviews,instructions:readArray(v.instructions).map(readInstructionRevision),purchases,returns,cancellation};
 if(advisor){result.privateNotes=readArray(v.privateNotes).map(input=>{const n=readObject(input);return {reviewId:readUuid(n.reviewId),note:text(n.note)};});result.instructionDrafts=readArray(v.instructionDrafts).map(input=>{const d=readObject(input);return {draftId:readUuid(d.draftId),baseInstructionVersion:readInteger(d.baseInstructionVersion),...readInstructionRevision(d)};});result.privatePurchases=readArray(v.privatePurchases).map(input=>{const p=readObject(input);return {purchaseId:readUuid(p.purchaseId),orderReference:text(p.orderReference,1000),receiptReference:text(p.receiptReference,1000)};});result.privateReturnEvents=readArray(v.privateReturnEvents).map(input=>{const e=readObject(input);return {eventId:readUuid(e.eventId),reference:text(e.reference,1000,true)};});}
 return result;
}
export function mapServiceReceipt(input:unknown,action:ServiceAction){const v=readObject(input);requireValue(v.operation===action);return {revision:readInteger(v.revision),operation:action,entityId:readUuid(v.entityId)};}
