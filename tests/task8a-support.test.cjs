const test=require('node:test'),a=require('node:assert/strict');
const {createCases,categories,categoriesFor,escalationCategories}=require('../src/services/operations/cases');
function fixture(){
 const records=[],calls=[];let next=1;
 const db={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},
  query:async(sql,args=[])=>{calls.push({sql,args});
   if(sql.startsWith('INSERT INTO support_cases')){const id=next++;records.push({id,user_id:args[0],category:args[1],subject:args[2],description:args[3]});return[{insertId:id}];}
   if(sql.startsWith('SELECT * FROM support_cases'))return[[records.find(r=>r.id===args[0])].filter(Boolean)];
   if(sql.startsWith('INSERT INTO'))return[{insertId:next++}];
   throw Error('Unexpected fixture query: '+sql);
  }};
 return{records,calls,service:createCases({getConnection:async()=>db})};
}
const actor=(id,roles)=>({id,roles}),scholar=actor(1,['Learner','Scholar']),admin=actor(2,['Admin']);
test('Scholar and staff receive Tax enquiries; ordinary Learner retains existing categories',()=>{
 a(categoriesFor(scholar).includes('Tax enquiries'));a(categoriesFor(admin).includes('Tax enquiries'));
 a(categoriesFor(actor(3,['SuperAdmin'])).includes('Tax enquiries'));
 a.deepEqual(categoriesFor(actor(4,['Learner'])),categories);
 a(!escalationCategories.includes('Tax enquiries'));
});
test('category results cannot mutate the shared base list',()=>{categoriesFor(scholar).push('Forged');categoriesFor(actor(4,['Learner'])).pop();a.equal(categories.at(-1),'Other');a(!categoriesFor(scholar).includes('Forged'));});
test('Scholar tax request preserves the complete free-form explanation and audit',async()=>{
 const f=fixture(),body={category:'Tax enquiries',subject:'Tax records question',description:'My complete explanation.\nPlease clarify which official authority I should contact.'};
 const result=await f.service.create(scholar,'support',body);
 a.equal(result.reference,'UC-1001');a.equal(f.records[0].description,body.description);
 a(f.calls.some(c=>c.sql.includes('admin_activity_log')&&c.args[1]==='SUPPORT_CREATED'));
});
test('Learner cannot forge a Scholar tax category; other existing requests still work',async()=>{
 const f=fixture(),learner=actor(4,['Learner']);
 await a.rejects(f.service.create(learner,'support',{category:'Tax enquiries',subject:'x',description:'x'}),e=>e.status===400);
 await f.service.create(learner,'support',{category:'Account',subject:'Existing flow',description:'Free explanation'});a.equal(f.records.length,1);
});
test('Admin can answer tax case with an official link, using the existing audited message path',async()=>{
 const f=fixture();await f.service.create(scholar,'support',{category:'Tax enquiries',subject:'Tax',description:'Please direct me to the authority.'});
 await f.service.message(admin,'support',1,{body:'Please see https://www.vero.fi/en/individuals/ . We cannot provide individualized tax advice.'});
 a(f.calls.some(c=>c.sql.startsWith('INSERT INTO support_messages')&&c.args[2].includes('vero.fi')));
 a(f.calls.some(c=>c.args[1]==='SUPPORT_MESSAGE'));
});
test('tax category does not bypass case ownership or internal-note authorization',async()=>{
 const f=fixture();await f.service.create(scholar,'support',{category:'Tax enquiries',subject:'Tax',description:'Question'});
 await a.rejects(f.service.message(actor(9,['Scholar']),'support',1,{body:'Other account'}),e=>e.status===404);
 await a.rejects(f.service.message(scholar,'support',1,{body:'Private',internal:true}),e=>e.status===403);
});
test('tax support does not grant administrative escalation creation',async()=>{
 const f=fixture();await a.rejects(f.service.create(scholar,'escalations',{category:'Other',title:'Tax',description:'Question'}),e=>e.status===403);
});
test('corrected company address remains behind the existing unverified publication gate',()=>{
 const entity=require('../src/legal/entities.json');a.equal(entity.markets.NG.address,'22, Bello Aniyera Street, Ijede, Lagos State, Nigeria.');a.equal(entity.verified,false);
});
test('Privacy v4 changes only the authorized address and preserves the exact prior text on reversal',()=>{
 const p=require('../src/legal/documents.json').find(d=>d.id==='privacy');
 a.equal(p.version,'task8a-owner-v4');
 const old=p.text.replace('22, Bello Aniyera Street, Ijede, Lagos State, Nigeria.','Bello Aniyera Street, Ijede, Ikorodu, Lagos, Nigeria.');
 a.equal(require('../src/legal/service').hash(old),'6dd5a3c7635978ebd7e65336c948a4f58066920c86acc2c92e09d6da53825e43');
});
