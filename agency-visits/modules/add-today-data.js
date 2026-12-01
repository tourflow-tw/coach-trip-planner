import {zoneMatches,groupKey,routeZone,floor,point,origin,groups,road} from './geo.js?v=1.31';
import {isPassed,buildPlan,orderedGroups} from './routing.js?v=1.31';

// Insert manual additions directly after already handled visits and before pending
// visits. A pending stop at the same address takes precedence, so there is only
// one visit to that building. Never overwrite log/status/rating data.
export function appendToday(rows,id,mode,date){
 const target=rows.find(a=>a.id===id);
 if(!target)throw Error('請選擇旅行社');
 if(target.routeExcluded||isPassed(target,date))throw Error('這間已排除或本週 pass，請先取消排除／pass 再加入');
 const zone=routeZone(target),same=groupKey(target);
 const candidates=rows.filter(a=>(mode==='building'?groupKey(a)===same:a.id===id)&&!a.routeExcluded&&!isPassed(a,date)&&a.planDate!==date&&!(a.logs||[]).some(l=>l.date===date)).sort((a,b)=>(floor(b)??-Infinity)-(floor(a)??-Infinity));
 if(!candidates.length)throw Error('所選旅行社今日已排入或已拜訪，請選擇其他同業');
 const scheduled=rows.filter(a=>a.planDate===date).sort((a,b)=>(Number(a.planOrder)||0)-(Number(b.planOrder)||0));
 const handled=a=>(a.logs||[]).some(l=>l.date===date);
 const samePending=scheduled.findIndex(a=>zoneMatches(a,zone)&&groupKey(a)===same&&!handled(a));
 // If the building already has pending doors, join that stop. Otherwise place
 // the new door at the boundary between completed and uncompleted visits.
 const lastHandled=scheduled.reduce((i,a,n)=>handled(a)?n:i,-1);
 const insertion=samePending>=0?samePending:lastHandled+1;
 const ordered=[...scheduled.slice(0,insertion),...candidates,...scheduled.slice(insertion)];
 const orders=new Map(ordered.map((a,i)=>[a.id,i+1]));
 const additions=new Set(candidates.map(a=>a.id));
 const updated=rows.map(a=>orders.has(a.id)?{...a,planDate:date,planOrder:orders.get(a.id),planRound:0,today:true}:a);
 return {rows:updated,zone,count:additions.size};
}

// First-visit mode is intentionally independent of the ordinary 3 km / 1.5 km
// corridor caps. A missing map coordinate must not erase an unvisited agency.
function buildNeverVisitedPlan(rows,settings,{zone,limit,selectedRoad,date}){
 if(!Number.isInteger(limit)||limit<1||limit>200)throw Error('目標家數請填 1 至 200');
 const candidates=rows.filter(a=>zoneMatches(a,zone)&&!a.routeExcluded&&!isPassed(a,date)&&a.planDate!==date&&!(a.logs||[]).length);
 const allGroups=groups(candidates,origin(settings));
 const preferred=selectedRoad?allGroups.filter(g=>g.rows.some(a=>road(a)===selectedRoad)):[];
 const remaining=allGroups.filter(g=>!preferred.includes(g));
 const ordered=[...orderedGroups(preferred,origin(settings)),...orderedGroups(remaining,origin(settings))];
 const chosen=[];let count=0;
 for(const group of ordered){if(count>=limit)break;chosen.push(group);count+=group.rows.length}
 return {ids:chosen.flatMap(g=>g.rows.map(a=>a.id)),groups:chosen,unknown:chosen.reduce((n,g)=>n+g.rows.filter(a=>!point(a)).length,0),availableCount:candidates.length};
}

// Continue after the last scheduled door; keep all original orders and completed visits.
export function appendSmartToday(rows,settings,{zone='main',limit=20,selectedRoad='',date,neverVisited=false}={}){
 if(!['main','neihu','all'].includes(zone))throw Error('請選擇拜訪區域');
 const available=rows.filter(a=>a.planDate!==date&&!(a.logs||[]).some(l=>l.date===date)&&(!neverVisited||!(a.logs||[]).length));
 const tail=rows.filter(a=>a.planDate===date&&zoneMatches(a,zone)&&!a.routeExcluded&&!isPassed(a,date)&&(!neverVisited||(a.logs||[]).some(l=>l.date===date))).sort((a,b)=>(Number(b.planOrder)||0)-(Number(a.planOrder)||0)).find(a=>point(a));
 const center=tail?{...point(tail),address:tail.address}:origin(settings);
 const plan=neverVisited?buildNeverVisitedPlan(available,settings,{zone,limit,selectedRoad,date}):buildPlan(available,{...settings,origin:center},{zone,limit,selectedRoad,date});
 if(!plan.ids.length)throw Error(neverVisited?'本區沒有符合條件、歷史完全沒跑過的旅行社':'本區沒有可追加的到期或尚未拜訪同業，請調整區域／路名，或使用手動追加');
 const planned=rows.filter(a=>a.planDate===date).sort((a,b)=>(Number(a.planOrder)||0)-(Number(b.planOrder)||0));
 const round=Math.max(0,...planned.map(a=>Number(a.planRound)||0))+1;
 const handled=a=>(a.logs||[]).some(l=>l.date===date);
 const insertion=neverVisited?planned.reduce((i,a,n)=>handled(a)?n+1:i,0):planned.length;
 const selected=new Map(plan.ids.map((id,i)=>[id,{planDate:date,planRound:round,today:true}]));
 const orderIds=[...planned.slice(0,insertion).map(a=>a.id),...plan.ids,...planned.slice(insertion).map(a=>a.id)];
 const orders=new Map(orderIds.map((id,i)=>[id,i+1]));
 const updated=rows.map(a=>orders.has(a.id)?{...a,...(selected.get(a.id)||{}),planOrder:orders.get(a.id)}:a);
 return{rows:updated,zone,count:plan.ids.length,added:plan.groups.flatMap(g=>g.rows),requested:limit,buildings:plan.groups.length,unknown:plan.unknown,availableCount:plan.availableCount??plan.ids.length};
}
