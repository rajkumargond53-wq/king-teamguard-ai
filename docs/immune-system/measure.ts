import os from 'node:os';
import { fixture } from '../../static/main-custom-ui/src/immune/test-fixture.ts';
import { coordinate } from '../../static/main-custom-ui/src/immune/coordinator.ts';
import { verifyMathReceipt } from '../../src/quant/phase3b.ts';
import { buildExecutiveDecision } from '../../static/main-custom-ui/src/lib/executiveDecision.ts';
import { DEFAULT_VERDICT_POLICY } from '../../src/quant/verdict.ts';
const data = await fixture();
let calls = 0;
const service = { forecast: async () => { calls++; return data; }, recover: async () => { calls++; return data; }, verify: async receipt => { calls++; return verifyMathReceipt(receipt, data.retrieval, ['SYN-1','SYN-2'], ['SYN']); }, fresh: async () => { calls++; return data; }, decide: data => buildExecutiveDecision(data, {status:'verified'}, {...DEFAULT_VERDICT_POLICY,goProbability:0.8},null) };
const samples = [];
for(let i=0;i<3;i++) {
  const before = process.memoryUsage().rss; const start = performance.now();
  for(let j=0;j<25;j++) { const outcome=await coordinate(service,()=>true,()=>{}); if(outcome?.assessment.state!=='healthy') throw new Error('Unexpected assessment'); }
  samples.push({runs:25,elapsedMs:performance.now()-start,rssBefore:before,rssAfter:process.memoryUsage().rss,maxRssKiB:process.resourceUsage().maxRSS});
}
console.log(JSON.stringify({kind:'local synthetic coordination, cached two-issue forecast/fresh adapters, actual mathematical verification replay; no Jira/network',environment:{cpu:os.cpus()[0].model,memoryBytes:os.totalmem(),platform:os.platform(),arch:os.arch(),node:process.version},issues:2,draws:1000,seed:314159,calls,samples},null,2));
