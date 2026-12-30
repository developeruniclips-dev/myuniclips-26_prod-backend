'use strict';
const test=require('node:test'),a=require('node:assert/strict'),{createData}=require('../src/services/operations/data');
test('Finnish finance pages scope both totals and records to EUR/Stripe, preserving generic legacy callers',async()=>{
 for(const view of ['legacy','allocations','review'])for(const country of ['FI',undefined]){
  const calls=[],pool={async query({sql},args){calls.push(sql);return [sql.startsWith('SELECT COUNT')?[{total:0}]:[]];}};await createData(pool).finance({view,country});
  const pages=calls.filter(sql=>/SELECT COUNT| LIMIT \?/.test(sql));a.equal(pages.length,2);
  for(const sql of pages){if(country==='FI'){a.match(sql,view==='legacy'?/p.currency='EUR'/:/o.provider='stripe' AND o.currency='EUR'/);}else a.doesNotMatch(sql,/ WHERE o.provider='stripe'| AND o.provider='stripe'| WHERE p.currency='EUR'/);}
 }
});
