import {defineHarness} from '@future-agi/omega-sdk';
import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {atomic} from './storage.mjs';

const project='NIKO455_recovery-investigator';
const head=execFileSync('/usr/bin/git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const harness=await defineHarness({name:'release-review',rootDir:'.omega/gate'}).start();

async function get(endpoint) {
  const response=await fetch('https://sonarcloud.io/api/'+endpoint+project+'&branch=main',{
    signal:AbortSignal.timeout(25000)
  });
  if (!response.ok) throw new Error('SonarQube HTTP '+response.status);
  return response.json();
}

async function inspect(ctx) {
  const analyses=await get('project_analyses/search?project=');
  const revision=analyses.analyses[0]?.revision;
  const {projectStatus}=await get('qualitygates/project_status?projectKey=');
  const latest=await get('project_analyses/search?project=');
  const current=revision===head && latest.analyses[0]?.revision===head;
  const ready=current && projectStatus.status==='OK';
  const state={head,revision,gate:projectStatus.status,ready};
  if (!ready) {
    const {issues}=await get('issues/search?resolved=false&componentKeys=');
    state.blockers=issues.map(({rule,component,line,message})=>({rule,component,line,message}));
    state.next=current?'Review gate conditions and findings':'Wait for analysis of this commit';
    state.conditions=projectStatus.conditions?.filter(c=>c.status!=='OK');
  }
  await ctx.artifacts.put(JSON.stringify(state),{kind:'json',label:'sonar-decision'});
  return state;
}

try {
  const result=await harness.defineAgentProcess({name:'gatekeeper',main:inspect}).start();
  if (!result.value || result.record.status!=='stopped') throw new Error('SonarQube check unavailable');
  mkdirSync('.private',{recursive:true,mode:0o700});
  atomic('.private/sonar.json',JSON.stringify(result.value,null,2));
  console.log(result.value);
  if (!result.value.ready) process.exitCode=1;
} finally {
  await harness.stop();
}
