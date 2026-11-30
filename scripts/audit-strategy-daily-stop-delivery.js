// Read-only synthetic diagnostics against current source. No runtime database,
// broker, credentials or strategy data are loaded. Nonzero exit = unresolved.
const fs=require('fs'),vm=require('vm');
const filename=require('path').join(__dirname, '../src/services/strategyDailyStopService.js');
const source=fs.readFileSync(filename,'utf8');
const cfg={enabled:true,consecutiveLossesToStop:2,countBreakEvenAsLoss:false,countSmallLossAsLoss:false,
smallLossThresholdR:-.3,breakevenEpsilonR:.05,useRealizedPnLOnly:true,stopUntil:'end_of_day',
resetTimezone:'Asia/Kuala_Lumpur',resetHour:0,resetMinute:0};
function harness(){
 const rows=new Map();
 const db={findOne:async q=>structuredClone(rows.get(q._id)||null),
 update:async(q,doc)=>{rows.set(q._id,structuredClone(doc));return 1;},
 find:async()=>[...rows.values()].map(x=>structuredClone(x)),remove:async()=>0};
 const deps={'../models/RiskProfile':{getActive:async()=>({}),getStrategyDailyStop:()=>cfg},
 '../config/db':{strategyDailyStopsDb:db},'./auditService':{REASON:{},signalFiltered(){},riskRejected(){}}};
 const module={exports:{}};
 vm.runInNewContext('(function(require,module,exports){'+source+'\n})',
 {Date,Number,String,Object,Map,Boolean,Math,Error,console})(
 name=>{if(!(name in deps))throw Error('unapproved dependency');return deps[name];},module,module.exports);
 return {service:module.exports,rows};
}
const base={scope:'live',strategy:'FIXTURE',symbol:'US30',timeframe:'5m'};
const t=(h,r,id,account='fixture-A')=>({...base,accountKey:account,eventId:id,tradeR:r,closedAt:'2026-09-20T0'+h+':00:00Z'});
(async()=>{
 const result=[];
 let h=harness();await h.service.recordTradeOutcome(t(1,-1,'same'),cfg);await h.service.recordTradeOutcome(t(1,-1,'same'),cfg);
 result.push({finding:'DUPLICATE_EVENT_COUNTS_TWICE',observed:[...h.rows.values()][0].consecutiveLossCount,required:1});
 h=harness();await Promise.all([h.service.recordTradeOutcome(t(1,-1,'one'),cfg),h.service.recordTradeOutcome(t(2,-1,'two'),cfg)]);
 result.push({finding:'CONCURRENT_DISTINCT_EVENTS_LOSE_UPDATE',observed:[...h.rows.values()][0].consecutiveLossCount,required:2});
 h=harness();await h.service.recordTradeOutcome(t(3,-1,'late-L'),cfg);await h.service.recordTradeOutcome(t(1,1,'early-W'),cfg);await h.service.recordTradeOutcome(t(2,-1,'middle-L'),cfg);
 result.push({finding:'DELIVERY_ORDER_CHANGES_STOP',observed:[...h.rows.values()][0].stopped,required:true});
 h=harness();await h.service.recordTradeOutcome(t(1,-1,'A','fixture-A'),cfg);await h.service.recordTradeOutcome(t(2,-1,'B','fixture-B'),cfg);
 result.push({finding:'ACCOUNTS_SHARE_ONE_COUNTER',observed:h.rows.size,required:2});
 const riskFile=require('path').join(__dirname, '../src/services/riskManager.js');
 const riskSource=fs.readFileSync(riskFile,'utf8');
 const riskRows=new Map();
 const riskDb={findOne:async q=>structuredClone(riskRows.get(q._id)||null),
 update:async(q,doc)=>{riskRows.set(q._id,structuredClone(doc));return 1;}};
 const riskDeps={'../config/instruments':{},'../config/db':{riskStateDb:riskDb},'../models/RiskProfile':{},
 './auditService':{},'./mt5Service':{},'./strategyDailyStopService':{},'./riskAccountingService':{},'./executionPolicyService':{},
 '../utils/timeframe':{},'../utils/closedLifecycleValuation':{},'./protectiveOrderService':{},
 './symbolCustomExecutionEligibilityService':{}};
 const riskModule={exports:{}};
 vm.runInNewContext('(function(require,module,exports){'+riskSource+'\n})',
 {Date,Number,String,Object,Map,Boolean,Math,Error,console,process:{env:{NODE_ENV:'test'}}})(
 name=>{if(!(name in riskDeps))throw Error('unapproved dependency');return riskDeps[name];},riskModule,riskModule.exports);
 const currentDay=new Date();
 await riskModule.exports.recordLoss(5,currentDay,'live',{eventId:'same-closure'});
 await riskModule.exports.recordLoss(5,currentDay,'live',{eventId:'same-closure'});
 result.push({finding:'ACCOUNT_LOSS_RETRY_COUNTS_TWICE',observed:await riskModule.exports.getTodayLoss(currentDay,'live'),required:5});
 console.log(JSON.stringify({source:filename,sourceSha256:require('crypto').createHash('sha256').update(source).digest('hex'),
 riskSource:riskFile,riskSourceSha256:require('crypto').createHash('sha256').update(riskSource).digest('hex'),
 verdict:result.some(p=>p.observed!==p.required)?'REPRODUCED_UNRESOLVED':'DIAGNOSTIC_PASS_ONLY',syntheticOnly:true,probes:result},null,2)); process.exitCode=result.some(p=>p.observed!==p.required)?2:0;
})().catch(e=>{console.error(e.message);process.exitCode=1;});
