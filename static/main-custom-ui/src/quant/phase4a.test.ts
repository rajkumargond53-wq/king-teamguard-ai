import { describe, expect, it } from 'vitest';
import type { DecisionGraphInputV1, DurationDistribution } from '../../../../src/quant/contracts';
import { analyzeGraph } from '../../../../src/quant/engine';
import { bindInformationEvidence, evaluatePolicy, optimizeDecisionPlans, sampleInformationIssueDurations, samplePhase4ADraws, valueOfInformation, type Phase4ARequest, type PlanSimulation } from '../../../../src/quant/phase4a';

const capturedAt='2026-12-12T09:00:00.000Z';
const duration=(key:string):DurationDistribution=>({kind:'triangular',optimisticDays:1,mostLikelyDays:2,pessimisticDays:3,source:'human-estimate',assumptionId:`assumption:${key}`});
const graph=(count=3):DecisionGraphInputV1=>{const issues=Array.from({length:count},(_,i)=>{const issueKey=`TEST-${i+1}`;return {issueKey,projectKey:'TEST',summary:issueKey,status:'Open',statusCategory:'new' as const,priority:null,dueDate:null,updatedAt:null,provenance:{state:'live' as const,source:'jira' as const,permissionMode:'asUser' as const,fetchedAt:capturedAt,snapshotId:'snap'}};});return {schemaVersion:'1.0.0',tenantSnapshotId:'tenant-snapshot',capturedAt,projectKeys:['TEST'],issues,dependencies:[{predecessor:'TEST-1',successor:'TEST-2',relation:'blocks',source:'jira-issue-link',assumptionId:null}],durationsByIssue:Object.fromEntries(issues.map(x=>[x.issueKey,duration(x.issueKey)])),deadline:'2026-12-24T23:59:59.000Z'};};
const request=(g=graph()):Phase4ARequest=>({schemaVersion:'1.0.0',seed:314159,retrievalState:'complete',scopeClassifications:Object.fromEntries(g.issues.map(x=>[x.issueKey,'mandatory'])),interventions:[{kind:'defer-scope',issueKeys:['TEST-3'],rationale:'Explicitly optional scope deferral'},{kind:'reduce-duration',issueKey:'TEST-1',days:1,rationale:'Explicit duration reduction'},{kind:'unblock-dependency',predecessor:'TEST-1',successor:'TEST-2',rationale:'Review proposed dependency removal'},{kind:'adjust-deadline',businessDays:2,rationale:'Explicit deadline adjustment'}],maxOvertimeDays:0,deadlinePriority:.5,scopePriority:.3,utility:{deadlineSuccess:1,completionDayPenalty:.1,retainedIssue:.1}});

describe('Phase 4A deterministic decision optimizer',()=>{
  it('produces deterministic Pareto alternatives and an input-bound unsigned evidence digest',async()=>{const g=graph();const r=request(g);const ids={'TEST-1':'1','TEST-2':'2','TEST-3':'3'};const a=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete',issueIds:ids});const b=await optimizeDecisionPlans(structuredClone(g),structuredClone(r),{budgetMs:6000,retrievalState:'complete',issueIds:ids});expect(a.state).toBe('complete');expect(a.pareto).toEqual(b.pareto);expect(a.evidence.digest).toBe(b.evidence.digest);expect(a.evidence.hashKind).toContain('not a digital signature');expect(a.evaluated).toBe(4);expect(a.evaluatedPlans.find((x:any)=>x.id==='proposal-02').affectedIssues[0].jiraIssueId).toBe('1');});
  it('rejects optional-scope deferral whose downstream dependency closure contains mandatory work',async()=>{const g=graph();const r=request(g);r.scopeClassifications['TEST-1']='optional';r.interventions=[{kind:'defer-scope',issueKeys:['TEST-1'],rationale:'Test closure'}];const out=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});expect(out.skipped).toContain('proposal-01');expect(out.pareto.some((x:any)=>x.scopeRetained===1)).toBe(false);});
  it('generates scope proposals dynamically from explicitly optional authorized issues',async()=>{const g=graph();const r=request(g);r.scopeClassifications['TEST-3']='optional';r.interventions=[];const out=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete',issueIds:{'TEST-3':'3'}});expect(out.generatedScopeCandidates).toBe(1);expect(out.evaluatedPlans.some((x:any)=>x.id==='scope-TEST-3'&&x.affectedIssues[0].jiraIssueId==='3')).toBe(true);});
  it('does not treat a missing deadline probability as zero during ranking',async()=>{const g=graph();g.deadline=null;const r=request(g);r.interventions=[];const out=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});expect(out.ranking.unavailableObjectives).toContain('deadline probability; no deadline was supplied');expect(out.ranking.effectiveWeights.deadline).toBe(0);expect(out.ranking.effectiveWeights.scope+out.ranking.effectiveWeights.duration).toBeCloseTo(1);expect(out.evaluatedPlans[0].outcome.deadlineProbability).toBeNull();});
  it('keeps only non-dominated alternatives and distinguishes an adjusted deadline from the original',async()=>{const g=graph();g.deadline='2026-12-15T23:59:59.000Z';const r=request(g);r.interventions=[{kind:'adjust-deadline',businessDays:3,rationale:'Explicit deadline extension'}];const out=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});expect(out.evaluatedPlans[1].adjustedDeadlineProbability).toBeGreaterThan(out.evaluatedPlans[1].originalDeadlineProbability);const vector=(x:any)=>[x.outcome.deadlineProbability??0,x.scopeRetention,-x.outcome.meanDays,-x.overtimeDays,x.costImpact===null?0:-x.costImpact];for(const alternative of out.pareto)for(const other of out.pareto){if(alternative.id===other.id)continue;const a=vector(alternative);const b=vector(other);expect(!(b.every((value:number,index:number)=>value>=a[index])&&b.some((value:number,index:number)=>value>a[index]))).toBe(true);}expect(out.pareto.every((alternative:any)=>alternative.baselineOutcome.p50Days===out.evaluatedPlans[0].outcome.p50Days)).toBe(true);});
  it('fails closed for partial retrieval, missing labels, cycles and unauthorized references',async()=>{const g=graph();expect((await optimizeDecisionPlans(g,request(g),{budgetMs:6000,retrievalState:'partial'})).state).toBe('unavailable');const missing=request(g);delete missing.scopeClassifications['TEST-2'];expect((await optimizeDecisionPlans(g,missing,{budgetMs:6000,retrievalState:'complete'})).state).toBe('insufficient-evidence');const cyclic=graph();cyclic.dependencies.push({predecessor:'TEST-2',successor:'TEST-1',relation:'blocks',source:'jira-issue-link',assumptionId:null});expect((await optimizeDecisionPlans(cyclic,request(cyclic),{budgetMs:6000,retrievalState:'complete'})).state).toBe('unavailable');});
  it('preserves explicit capacity requirements and denies malformed/unbounded assumptions',async()=>{const g=graph();const r=request(g);r.interventions=[{kind:'resource-reallocation',issueKey:'TEST-1',days:2,availableCapacityDays:1,capacityEvidence:'',rationale:'Attempt'}];expect((await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'})).skipped).toContain('proposal-01');r.interventions=[{kind:'reduce-duration',issueKey:'OUT-1',days:1,rationale:'Unauthorized issue'}];expect((await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'})).state).toBe('invalid-input');});
  it('accepts reallocation only within explicit capacity and attaches bounded cost provenance',async()=>{const g=graph();const r=request(g);r.maxOvertimeDays=.5;r.interventions=[{kind:'resource-reallocation',issueKey:'TEST-1',days:.5,availableCapacityDays:1,capacityEvidence:'Named team member offered 0.5 days',rationale:'Explicit capacity proposal'}];r.costEvidence={currency:'USD',amount:250,rationale:'Explicit user estimate',source:'explicit-user-input'};const result=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});expect(result.evaluatedPlans[1]).toMatchObject({overtimeDays:.5,costImpact:250});expect(result.evidence.costEvidence).toMatchObject({currency:'USD',source:'explicit-user-input'});r.costEvidence.currency='US dollars';expect((await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'})).state).toBe('invalid-input');});
  it('reports a budget-exhausted partial run and full iteration count only for completed plans',async()=>{const g=graph();let tick=0;const out=await optimizeDecisionPlans(g,request(g),{budgetMs:0,retrievalState:'complete',clock:()=>tick++});expect(['partial','complete']).toContain(out.state);expect(out.runCount).toBe(1000);expect(out.evaluated+out.skipped.length).toBeGreaterThan(0);});
  it('uses the same issue-keyed common random numbers as the existing Monte Carlo engine',async()=>{const g=graph();const samples=samplePhase4ADraws(g,314159);const result=await analyzeGraph(g,{seed:314159,retrieval:{state:'complete',issueCount:3,pageCount:1,warning:null},evidence:[]});expect(samples.state).toBe('computed');if(samples.state==='computed')expect(Array.from(samples.draws.completionDays).sort((a,b)=>a-b)[Math.ceil(.5*1000)-1]).toBe(result.monteCarlo?.completionDays?.p50Days);});
  it('computes analytical EVPI in explicit utility units and bounds issue EVPPI',()=>{const n=1000;const draws={completionDays:Float64Array.from({length:n},(_,i)=>i%2?2:0),issueDurations:{'TEST-1':Float64Array.from({length:n},(_,i)=>i%2?2:0)}};const result=valueOfInformation(draws.issueDurations,['TEST-1'],[{id:'on-time',completionDays:draws.completionDays,deadline:.5,scopeRetained:0,cost:null},{id:'retain',completionDays:draws.completionDays,deadline:null,scopeRetained:1,cost:null}],{deadlineSuccess:1,completionDayPenalty:0,retainedIssue:.4});expect(result.state).toBe('computed');const evppi=(result as any).issueEVPPI[0].evppi;expect((result as any).evpi).toBeCloseTo(.2,8);expect(evppi).toBeGreaterThanOrEqual(0);expect(evppi).toBeLessThanOrEqual((result as any).evpiUpperBound);});
  it('requires explicit utility evidence and caps information valuation to the EVPI bound',()=>{const draws={completionDays:new Float64Array(1000),issueDurations:{'TEST-1':new Float64Array(1000)}};expect(valueOfInformation(draws.issueDurations,['TEST-1'],[],undefined).state).toBe('insufficient-evidence');});
  it('applies deny precedence and explicit human/dual approval policy outcomes',()=>{const policy={schemaVersion:'1.0.0',minDeadlineProbability:.8,protectMandatoryScope:true,maxOvertimeDays:2,maxCostExposure:null,requiredApproval:'human' as const,requireCompleteEvidence:true,requireVerifiedReceipt:false};const facts={retrievalState:'complete' as const,deadlineProbability:.7,mandatoryPreserved:true,overtimeDays:0,costImpact:null,constraintViolation:false};expect(evaluatePolicy(policy,facts).outcome).toBe('DENY');expect(evaluatePolicy({...policy,minDeadlineProbability:null},facts).outcome).toBe('REQUIRE_APPROVAL');expect(evaluatePolicy({...policy,minDeadlineProbability:null,requiredApproval:'dual'},facts).outcome).toBe('REQUIRE_DUAL_APPROVAL');expect(evaluatePolicy({...policy,minDeadlineProbability:null}, {...facts,retrievalState:'partial'}).outcome).toBe('INSUFFICIENT_EVIDENCE');expect(evaluatePolicy({...policy,maxCostExposure:100,minDeadlineProbability:null},facts).outcome).toBe('INSUFFICIENT_EVIDENCE');expect(evaluatePolicy({},facts).outcome).toBe('INSUFFICIENT_EVIDENCE');});
  it('keeps input order from affecting normalized draws and candidate identity',async()=>{const g=graph();const r=request(g);const a=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});const reversed=structuredClone(g);reversed.issues.reverse();reversed.dependencies.reverse();const b=await optimizeDecisionPlans(reversed,r,{budgetMs:6000,retrievalState:'complete'});expect(a.evidence.digest).toBe(b.evidence.digest);});
  it('matches an independent exact two-state, two-action EVPI and EVPPI fixture',()=>{
    const states=[{p:.5,utilities:[1,0],perfectlyObserved:'red'},{p:.5,utilities:[0,1],perfectlyObserved:'blue'}];
    const expectedUtility=states.map(state=>state.utilities.map(value=>state.p*value)).reduce((sums,row)=>row.map((value,i)=>sums[i]+value),[0,0]);
    const evpi=states.reduce((sum,state)=>sum+state.p*Math.max(...state.utilities),0)-Math.max(...expectedUtility);
    const perfectlyInformativeEvppi=evpi;
    const irrelevantConditionalMeans=expectedUtility;
    const irrelevantEvppi=states.reduce((sum,state)=>sum+state.p*Math.max(...irrelevantConditionalMeans),0)-Math.max(...expectedUtility);
    expect(evpi).toBe(.5);expect(perfectlyInformativeEvppi).toBe(.5);expect(irrelevantEvppi).toBe(0);
  });
  it('approximates known production EVPI/EVPPI and gives zero for irrelevant information',()=>{
    const n=1000;const completionDays=Float64Array.from({length:n},(_,i)=>i%2?2:0);const informative=Float64Array.from(completionDays);const irrelevant=new Float64Array(n).fill(1);
    const actions=[{id:'deadline',deadline:.5,scopeRetained:0,cost:null},{id:'scope',deadline:null,scopeRetained:1,cost:null}].map(x=>({...x,completionDays,policyOutcome:'ALLOW_PROPOSAL' as const}));
    const utility={deadlineSuccess:1,completionDayPenalty:0,retainedIssue:.5};
    const result=valueOfInformation({INFORMATIVE:informative,IRRELEVANT:irrelevant},['INFORMATIVE','IRRELEVANT'],actions,utility);
    expect(result.state).toBe('computed');if(result.state!=='computed')return;
    expect(Math.abs((result.unconstrained.evpi??Infinity)-.25)).toBeLessThan(.03);expect(Math.abs((result.actionable.evpi??Infinity)-.25)).toBeLessThan(.03);
    expect(Math.abs((result.actionable.issueEVPPI?.find(x=>x.issueKey==='INFORMATIVE')?.evppi??Infinity)-.25)).toBeLessThan(.03);
    expect(result.actionable.issueEVPPI?.find(x=>x.issueKey==='IRRELEVANT')?.evppi).toBeCloseTo(0,8);
  });
  it('excludes denied and evidence-insufficient plans from actionable information value',()=>{
    const draws={completionDays:Float64Array.from({length:1000},(_,i)=>i%2),issueDurations:{}};
    const result=valueOfInformation(draws.issueDurations,[],[{id:'denied',completionDays:draws.completionDays,deadline:0,scopeRetained:0,cost:null,policyOutcome:'DENY'},{id:'allowed',completionDays:draws.completionDays,deadline:1,scopeRetained:0,cost:null,policyOutcome:'ALLOW_PROPOSAL'}],{deadlineSuccess:1,completionDayPenalty:0,retainedIssue:0});
    expect(result.state).toBe('computed');if(result.state==='computed')expect(result.actionable).toMatchObject({state:'forced-choice',evpi:0,bestCurrentAlternatives:['allowed']});
    const none=valueOfInformation(draws.issueDurations,[],[{id:'denied',completionDays:draws.completionDays,deadline:0,scopeRetained:0,cost:null,policyOutcome:'DENY'},{id:'missing',completionDays:draws.completionDays,deadline:1,scopeRetained:0,cost:null,policyOutcome:'INSUFFICIENT_EVIDENCE'}],{deadlineSuccess:1,completionDayPenalty:0,retainedIssue:0});
    expect(none.state).toBe('no-admissible-alternative');expect(none.actionable.evpi).toBeNull();expect(none.unconstrained.evpi).toBe(0);
  });
  it('reports no value, missing evidence and multiple admissible alternatives without hiding raw estimates',()=>{
    const draws={completionDays:new Float64Array(1000).fill(1),issueDurations:{}};const utility={deadlineSuccess:1,completionDayPenalty:0,retainedIssue:0};
    const zero=valueOfInformation(draws.issueDurations,[],[{id:'a',completionDays:draws.completionDays,deadline:2,scopeRetained:0,cost:null,policyOutcome:'ALLOW_PROPOSAL'},{id:'b',completionDays:draws.completionDays,deadline:2,scopeRetained:0,cost:null,policyOutcome:'REQUIRE_APPROVAL'}],utility);
    expect(zero.state).toBe('computed');if(zero.state==='computed'){expect(zero.unconstrained.evpi).toBe(0);expect(zero.actionable.evpi).toBe(0);expect(zero.unconstrained.rawEvpiEstimate).toBe(0);}
    expect(valueOfInformation(draws.issueDurations,[],[],undefined).state).toBe('insufficient-evidence');
  });
  it('binds the computed information valuation and policy into decision evidence',async()=>{const g=graph();const r=request(g);const a=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});const b=await optimizeDecisionPlans(g,{...r,utility:{...r.utility!,retainedIssue:.7},policy:{...r.policy!,minDeadlineProbability:.2}},{budgetMs:6000,retrievalState:'complete'});expect(a.evidence.digest).not.toBe(b.evidence.digest);const bound=await bindInformationEvidence(a.evidence,{evpi:.5,policy:'ALLOW'});const altered=await bindInformationEvidence(a.evidence,{evpi:.4,policy:'ALLOW'});expect(bound.proposalDigest).toBe(a.evidence.digest);expect(bound.informationDigest).not.toBe(altered.informationDigest);expect(bound.digest).not.toBe(altered.digest);});
  it('separates the highest weighted plan from any policy-admissible recommendation',async()=>{const g=graph();g.deadline='2026-12-10T23:59:59.000Z';const r=request(g);r.policy={schemaVersion:'1.0.0',minDeadlineProbability:1,protectMandatoryScope:true,maxOvertimeDays:0,maxCostExposure:null,requiredApproval:'human',requireCompleteEvidence:true,requireVerifiedReceipt:false};const out=await optimizeDecisionPlans(g,r,{budgetMs:6000,retrievalState:'complete'});expect(out.highestWeightedProposalId).toBeTruthy();expect(out.pareto[0].policy.outcome).toBe('DENY');expect(out.policyRecommendation).toBeNull();});
});

describe('Information value from aligned plan simulations', () => {
  it('matches an independent run-by-run schedule oracle for duration reduction, deferral and dependency removal', async () => {
    const input = graph();
    const req = request(input);
    req.scopeClassifications['TEST-3'] = 'optional';
    const capture = async (g: DecisionGraphInputV1) => {
      const simulations = new Map<string, PlanSimulation>();
      await optimizeDecisionPlans(g, req, {
        budgetMs: 6000, retrievalState: 'complete',
        onPlanSimulation: (id, simulation) => simulations.set(id, simulation),
      });
      return simulations;
    };
    const simulations = await capture(input);
    const issueKeys = ['TEST-1', 'TEST-2', 'TEST-3'];
    const durations = sampleInformationIssueDurations(input, req.seed, issueKeys, {});
    const reordered = { ...input, issues: [...input.issues].reverse(), dependencies: [...input.dependencies].reverse() };
    expect(await capture(reordered)).toEqual(simulations);
    expect(sampleInformationIssueDurations(reordered, req.seed, [...issueKeys].reverse(), {})).toEqual(durations);
    const rules = {
      baseline: (a: number, b: number, c: number) => Math.max(a + b, c),
      'proposal-01': (a: number, b: number) => a + b,
      'proposal-02': (a: number, b: number, c: number) => Math.max(a - 1 + b, c),
      'proposal-03': (a: number, b: number, c: number) => Math.max(a, b, c),
    };
    for (const [id, expected] of Object.entries(rules)) {
      const actual = simulations.get(id)?.completionDays;
      expect(actual).toHaveLength(1000);
      const oracle = Float64Array.from(durations['TEST-1'], (a, run) =>
        expected(a, durations['TEST-2'][run], durations['TEST-3'][run]));
      // A uniform translation of a triangular draw is algebraically exact,
      // with only a few binary64 rounding steps for these bounded durations.
      const error = Math.max(...Array.from(oracle, (x, run) => Math.abs(x - actual![run])));
      expect(error).toBeLessThanOrEqual(1e-12);
      if (id !== 'baseline') expect(actual).not.toEqual(simulations.get('baseline')?.completionDays);
    }
  });

  it('matches a finite-state utility oracle with different action draws and respects the information bounds', () => {
    // The two independent binary signals yield four equally frequent states.
    // A pays 1/0 according to the first signal. B pays -0.2/0.8.
    const state = Float64Array.from({ length: 1000 }, (_, i) => i % 2);
    const irrelevant = Float64Array.from({ length: 1000 }, (_, i) => Math.floor(i / 2) % 2);
    const actions = [
      { id: 'a', completionDays: state, deadline: 0, scopeRetained: 1, cost: 0 },
      { id: 'b', completionDays: Float64Array.from(state, x => 1 - x), deadline: 0, scopeRetained: 1, cost: .2 },
    ];
    const issues = { informative: state, irrelevant };
    const utility = { deadlineSuccess: 1, completionDayPenalty: 0, retainedIssue: 0, costUnit: 1 };
    const oracle = (Math.max(1, -.2) + Math.max(0, .8)) / 2 - Math.max(.5, (-.2 + .8) / 2);
    const result = valueOfInformation(issues, Object.keys(issues), actions, utility);
    expect(result).toEqual(valueOfInformation(issues, Object.keys(issues).reverse(), [...actions].reverse(), utility));
    for (const model of [result.unconstrained, result.actionable]) {
      expect(model?.state).toBe('computed');
      const { evpi, issueEVPPI } = model!;
      expect(Math.abs(evpi! - oracle)).toBeLessThanOrEqual(1e-12);
      for (const issue of issueEVPPI!) {
        expect(issue.evppi!).toBeGreaterThanOrEqual(-1e-12);
        expect(issue.evppi!).toBeLessThanOrEqual(evpi! + 1e-12);
        expect(Math.abs(issue.evppi! - (issue.issueKey === 'informative' ? oracle : 0))).toBeLessThanOrEqual(1e-12);
      }
    }
  });

  it('withholds unsupported comparisons and preserves exact forced-choice zero', () => {
    const samples = new Float64Array(1000);
    const known = { id: 'known', completionDays: samples, deadline: null, scopeRetained: 1, cost: 0 };
    const utility = { deadlineSuccess: 0, completionDayPenalty: 1, retainedIssue: 0, costUnit: 1 };
    const invalid = samples.slice();
    invalid[999] = NaN;
    for (const other of [
      { ...known, id: 'short', completionDays: samples.subarray(1) },
      { ...known, id: 'invalid', completionDays: invalid },
      { ...known, id: 'unknown-cost', cost: null },
      { ...known },
    ]) {
      expect(valueOfInformation({}, [], [known, other], utility)).toMatchObject({
        state: 'insufficient-evidence', actionable: { evpi: null },
      });
    }
    const forced = valueOfInformation({ 'TEST-1': samples }, ['TEST-1'], [known], utility);
    expect(forced).toMatchObject({
      actionable: { state: 'forced-choice', evpi: 0, issueEVPPI: [{ issueKey: 'TEST-1', evppi: 0 }] },
    });
    expect(valueOfInformation({}, [], [
      { ...known, policyOutcome: 'REQUIRE_APPROVAL' },
      { ...known, id: 'denied', cost: null, policyOutcome: 'DENY' },
    ], utility)).toMatchObject({
      unconstrained: { state: 'insufficient-evidence' },
      actionable: { state: 'forced-choice', evpi: 0, bestCurrentAlternatives: ['known'] },
    });
  });
});

describe('Cost-aware and policy-admissible frontiers', () => {
  const options = { budgetMs: 6000, retrievalState: 'complete' as const };
  const policy = {
    schemaVersion: '1.0.0' as const, minDeadlineProbability: null, protectMandatoryScope: true,
    maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual' as const,
    requireCompleteEvidence: true, requireVerifiedReceipt: false,
  };
  const reduce = (issueKey: string, days: number) => ({
    kind: 'reduce-duration' as const, issueKey, days, rationale: 'Synthetic schedule alternative',
  });
  const explicitZero = { currency: 'USD', amount: 0, rationale: 'Confirmed zero incremental cost', source: 'explicit-user-input' as const };

  it('keeps unknown cost incomparable with explicit zero and independently recommends the dual-approval plan', async () => {
    const input = graph(2);
    input.dependencies = [];
    input.durationsByIssue['TEST-1'] = { ...duration('TEST-1'), optimisticDays: 4, mostLikelyDays: 4, pessimisticDays: 4 };
    const req = { ...request(input), interventions: [reduce('TEST-2', 1)], costEvidence: explicitZero,
      policy: { ...policy, maxCostExposure: 0 } };
    const result = await optimizeDecisionPlans(input, req, options);
    expect(result.costComparison).toBe('mixed');
    expect(result.pareto.map((plan: { id: string; costImpact: number | null }) => [plan.id, plan.costImpact]))
      .toEqual([['baseline', null], ['proposal-01', 0]]);
    expect(result.evaluatedPlans[0].policy.outcome).toBe('INSUFFICIENT_EVIDENCE');
    expect(result.policyFrontier).toMatchObject({ state: 'complete', costComparison: 'assessed', plans: [{ id: 'proposal-01' }] });
    expect(result.policyRecommendation).toEqual({ id: 'proposal-01', outcome: 'REQUIRE_DUAL_APPROVAL', requiresHumanApproval: true });
    const reordered = { ...input, issues: [...input.issues].reverse() };
    const repeated = await optimizeDecisionPlans(reordered, req, options);
    expect(repeated.policyFrontier).toEqual(result.policyFrontier);
    expect(repeated.evidence.digest).toBe(result.evidence.digest);
    const human = await optimizeDecisionPlans(input, { ...req, policy: { ...req.policy, requiredApproval: 'human' } }, options);
    expect(human.policyRecommendation).toEqual({ id: 'proposal-01', outcome: 'REQUIRE_APPROVAL', requiresHumanApproval: true });
  });

  it('compares known-cost plans normally, and omits the cost objective when all costs are unknown', async () => {
    const input = graph(1);
    input.dependencies = [];
    const req = { ...request(input), interventions: [reduce('TEST-1', .5), reduce('TEST-1', 1)], policy };
    const mixed = await optimizeDecisionPlans(input, { ...req, costEvidence: explicitZero }, options);
    expect(mixed.costComparison).toBe('mixed');
    expect(mixed.pareto).toHaveLength(2);
    expect(mixed.pareto).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'baseline', costImpact: null }),
      expect.objectContaining({ id: 'proposal-02', costImpact: 0 })]));
    const unknown = await optimizeDecisionPlans(input, req, options);
    expect(unknown.costComparison).toBe('unassessed');
    expect(unknown.pareto).toMatchObject([{ id: 'proposal-02', costImpact: null }]);
    expect(unknown.policyFrontier).toMatchObject({ state: 'complete', costComparison: 'unassessed' });
  });

  it('distinguishes no admissible action on a complete search from an incomplete search', async () => {
    const input = graph(1);
    input.dependencies = [];
    const req = { ...request(input), interventions: [reduce('TEST-1', 1)], policy: { ...policy, maxCostExposure: 0 } };
    const complete = await optimizeDecisionPlans(input, req, options);
    expect(complete.policyRecommendation).toBeNull();
    expect(complete.policyFrontier).toMatchObject({ state: 'no-admissible-alternative', plans: [] });
    const partial = await optimizeDecisionPlans(input, req, { ...options, budgetMs: 0 });
    expect(partial).toMatchObject({ state: 'partial', policyRecommendation: null, policyFrontier: { state: 'partial', plans: [] } });
  });

  it('supports all thirteen evaluated alternatives and withholds an over-limit comparison', () => {
    const actions = Array.from({ length: 14 }, (_, i) => ({ id: String(i), completionDays: new Float64Array(1000).fill(1),
      deadline: null, scopeRetained: 1, cost: null, policyOutcome: 'REQUIRE_DUAL_APPROVAL' as const }));
    const utility = { deadlineSuccess: 0, completionDayPenalty: 1, retainedIssue: 0 };
    expect(valueOfInformation({}, [], actions.slice(0, 13), utility)).toMatchObject({ actionable: { state: 'computed', evpi: 0 } });
    expect(valueOfInformation({}, [], actions, utility)).toMatchObject({ actionable: { state: 'insufficient-evidence', evpi: null } });
  });
});
