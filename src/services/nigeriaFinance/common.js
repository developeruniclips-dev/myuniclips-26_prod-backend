'use strict';
const S=require('../nigeriaPayouts/security');
const fail=(code,status=409)=>{throw Object.assign(Error('Nigerian financial operation refused: '+code),{code:'NG_FINANCE_'+code,status});};
const text=(s,max=4000)=>{if(typeof s!=='string'||s.trim().length<8||s.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(s))fail('REASON_REQUIRED',400);return s.trim();};
const providerId=s=>{if(typeof s==='number'&&!Number.isSafeInteger(s))fail('PROVIDER_ID_INVALID',400);s=String(s);if(!/^[1-9]\d{0,19}$/.test(s))fail('PROVIDER_ID_INVALID',400);return s;};
function paging(q={}){const limit=Number(q.limit||25),page=Number(q.page||1);if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(page)||page<1||page>10000)fail('PAGE_INVALID',400);return {limit,page,offset:(page-1)*limit};}
function dates(q={}){for(const f of ['from','through'])if(q[f]&&!require('../nigeriaPayouts/calendar').validDate(q[f]))fail('DATE_INVALID',400);if(q.from&&q.through&&q.from>q.through)fail('DATE_INVALID',400);return q;}
function protect(o){if(o?.id==='e3953de6-9b40-4dee-a61f-c8292682f016'||Number(o?.purchase_id)===2&&Number(o?.subject_id)===3841&&Number(o?.scholar_id)===50)fail('COMPLETED_PILOT_PROTECTED');}
function redactProvider(d){if(!d||typeof d!=='object')fail('PROVIDER_EVIDENCE_REQUIRED');return {id:d.id==null?null:String(d.id),status:d.status,currency:d.currency,amount:d.amount,reference:d.reference||d.transaction_reference||null,domain:d.domain};}
function waitingDate(start,days,raw){if(!Number.isInteger(days)||days<2||days>60)fail('WAIT_POLICY_INVALID',503);const C=require('../nigeriaPayouts/calendar'),cal=C.calendar(raw);let date=C.lagosDate(start),count=0;while(count<days){date=C.addDays(date,1);if(cal.workingDate(date)===date)count++;}return new Date(date+'T00:00:00+01:00');}
function refundShare(gross,scholar,refunded){[gross,scholar].forEach(v=>S.minor(v));S.minor(refunded,true);if(refunded>gross)fail('REFUND_EXCEEDS_SALE');return Number(BigInt(scholar)*BigInt(refunded)/BigInt(gross));}
async function actorRole(d,id,roles){const [r]=await d.query('SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?',[S.minor(id)]);if(!r.some(x=>roles.includes(x.name)))fail('ASSIGNEE_AUTHORITY',400);}
function dateBound(date,next=false){if(!require('../nigeriaPayouts/calendar').validDate(date))fail('DATE_INVALID',400);return new Date((next?require('../nigeriaPayouts/calendar').addDays(date,1):date)+'T00:00:00+01:00');}
module.exports={dateBound,...S,fail,text,providerId,paging,dates,protect,redactProvider,waitingDate,refundShare,actorRole};
