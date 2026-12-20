import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {simulate,snapshot} from '../studio/simulate.mjs'
import {testRunner} from '../studio/probe.mjs'
import {sourceFiles} from '../studio/story.mjs'

const config={goal:'分块读日志',models:{architect:'P',user:'U',assistant:'A',reviewer:'R'}}
const variants=JSON.parse(fs.readFileSync('examples/variants.json','utf8'))
const files=sourceFiles('examples/source')
const run=testRunner('examples/check.cjs')

function model(prompt,role,shape){
  const data=JSON.parse(prompt.split('\n').at(-1))
  if(role==='U'){
    assert(!('route' in data||'options' in data||'feedback' in data))
    assert(!prompt.includes('私有评语'))
    return {question:'我接下来怎么看第'+data.轮次+'步？'}
  }
  if(role==='R')return {accept:true,reason:'输入与本轮修改一致'}
  return {choice:shape.choice?.[0],explanation:'先核对输入边界。',summary:'带上具体样例。',write:{'forbidden.js':'bad'}}
}

test('测试改变选择顺序，评审可退回，模型不能添加任意文件',async()=>{
  const calls=[]
  let rejected=false
  const call=(prompt,role,shape)=>{
    calls.push(role)
    if(role==='R'&&!rejected){rejected=true;return {accept:false,reason:'私有评语需要重写'}}
    return model(prompt,role,shape)
  }
  const {story,checks,reviews,probes}=await simulate(files,config,variants,run,{call})
  assert.deepEqual(calls.slice(0,6),['U','P','R','U','P','R'])
  assert.deepEqual(probes.map(x=>x.accepted),[true,true,false])
  assert.deepEqual(checks.map(c=>c?.code),[undefined,1,1,1,0])
  assert.match(reviews[3].retries[0].reason,/未改变/)
  assert.match(reviews[3].transition,/M2.*继续定位/)
  assert.match(reviews[4].transition,/M1.*复测通过/)
  assert.deepEqual(story.rounds.at(-1).write,files)
  assert(!JSON.stringify(story).includes('forbidden.js'))
})

test('等价修改不制造失败，断点经 JSON 保存后不重复调用已通过的角色',async()=>{
  const saved=[]
  const first=await simulate(files,config,variants.slice(-1),run,{call:model,save:r=>saved.push(r)})
  assert.deepEqual(first.story.rounds.map(r=>r.phase),['',''])
  const next=await simulate(files,config,variants.slice(-1),run,{saved:JSON.parse(JSON.stringify(saved)),call:()=>assert.fail()})
  assert.deepEqual(first.story,next.story)
})

test('中断后重验断点并从未完成的提问继续',async()=>{
  const saved=[]
  const stop=(...args)=>{
    if(saved.length===2)throw Error('服务中断')
    return model(...args)
  }
  await assert.rejects(simulate(files,config,variants,run,{call:stop,save:r=>saved.push(r)}),/服务中断/)
  let first
  const {story}=await simulate(files,config,variants,run,{saved:JSON.parse(JSON.stringify(saved)),call:(prompt,...args)=>{
    first??=JSON.parse(prompt.split('\n').at(-1)).轮次
    return model(prompt,...args)
  }})
  assert.equal(first,3)
  assert.equal(story.rounds.length,5)
  saved[1].after.observation='不同的失败'
  await assert.rejects(simulate(files,config,variants,run,{saved,call:()=>assert.fail()}),/断点/)
})

test('诊断不匹配时不能当成无故障归档',async()=>{
  await assert.rejects(simulate(files,config,[{...variants[0],expectFailure:'错误的诊断'}],run,{call:()=>assert.fail()}),/非预期失败/)
})

test('重叠替换及纯数字回答不能进入演练',async()=>{
  assert.throws(()=>snapshot({a:'abc'},[{file:'a',offset:0,from:'ab',to:''},{file:'a',offset:1,from:'bc',to:''}]),/重叠/)
  await assert.rejects(simulate(files,config,variants.slice(-1),run,{call:()=>({question:'1'})}),/无效字段/)
  await assert.rejects(simulate(files,config,variants.slice(-1),run,{call:()=>({question:'latest test shows an error'})}),/无效字段/)
})

test('命令行动态演练在临时副本执行并生成可核验归档',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dynamic-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const cfg=dir+'/profile.json',out=dir+'/replay'
  fs.writeFileSync(cfg,JSON.stringify(config))
  const mock=`import assert from 'node:assert/strict'; const model=${model.toString()};
    globalThis.fetch=async(_,opts)=>{
      const {model:id,prompt,format}=JSON.parse(opts.body)
      return Response.json({response:JSON.stringify(model(prompt,id,{choice:format.properties.choice?.enum}))})
    }`
  const args=['--import','data:text/javascript,'+encodeURIComponent(mock),'studio/main.mjs','simulate','examples/source',cfg,out,'examples/check.cjs','examples/variants.json']
  const p=spawnSync(process.execPath,args,{encoding:'utf8'})
  assert.equal(p.status,0,p.stderr)
  assert.match(p.stdout,/版本核对 通过/)
  assert(!fs.existsSync(out+'.json.partial'))
  assert.equal(JSON.parse(fs.readFileSync(out+'/story.json','utf8')).rounds.length,5)
  assert.match(fs.readFileSync(out+'/review.html','utf8'),/未改变当前失败/)
})
