import {eventRules,eventProof} from './eventProof.ts';
import {movementRules,movementProof} from './movementProof.ts';
import {purchaseRules,purchaseProof,purchaseNeed} from './commerceProof.ts';
import {signingRules,signingProof} from './signingProof.ts';
import type {DataItem} from './data.ts';

// 仅返回判定和固定说明，账号、商户、凭证字段均不得传入面板。
export function receiptStatus(id:string,items:DataItem[]){
  if(Object.hasOwn(eventRules,id)){
    const r=eventProof(id,items);
    return {family:'钱包事件',matched:!!r.proof,message:r.message,need:eventRules[id].title};
  }
  if(Object.hasOwn(movementRules,id)){
    const r=movementProof(id,items);
    return {family:'钱包收支',matched:!!r.proof,message:r.message,need:movementRules[id].title};
  }
  const purchase=Object.hasOwn(purchaseRules,id);
  if(!purchase&&!Object.hasOwn(signingRules,id))return;
  const result=purchase?purchaseProof(id,items):signingProof(id,items);
  return {family:purchase?'历史消费':'快付回执',matched:!!result.proof,message:result.message,
    need:purchase?purchaseNeed(purchaseRules[id]):signingRules[id]};
}
