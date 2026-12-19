import test from 'node:test'
import assert from 'node:assert/strict'
import {aggregate,signal,suggestion} from '../studio/behavior.mjs'
import {rewrite,inspect} from '../studio/session.mjs'
import {chooser} from '../project-replay/scripts/voices.mjs'
import {probe} from '../studio/probe.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'

const config={profile:'developer',goal:'我想自己写分行器',models:{user:'U',assistant:'A',reviewer:'R'},seed:10}
const row={key:'R01',question:'请看看我写的函数',answer:'原始答复',note:'隐藏计划',summary:'原结论',
  author:'AI',files:['+ a.js'],patch:'助手补丁',result:{code:1,detail:'断言失败',output:'完整输出'}}

test('只计算会话内实际相邻发言，去重，缺失输入不跨过',()=>{
  const chat=(URL,...messages)=>({URL,Conversations:messages.map(Prompt=>({Prompt}))})
  const a=chat('a','def foo():','ValueError: bad','', 'why?')
  const b=chat('b','OK')
  const result=aggregate({Sources:[{ChatgptSharing:[a,b]},{ChatgptSharing:[a]}]})
  assert.deepEqual(result,{sessions:2,prompts:4,multi:1,pairs:1,first:{snippet:1,other:1},transitions:{snippet:{diagnostic:1}}})
  assert.equal(signal('TypeError: failed?'),'diagnostic')
  assert(!JSON.stringify(result).includes('bad'))
})

test('保持用户背景并根据已发生的失败切换方向',()=>{
  const rng=chooser(1)
  assert.match(suggestion([],false,'student',rng),/计划/)
  assert.match(suggestion([{check:{code:1}}],true,'student',rng),/失败/)
  const stats={first:{other:1},transitions:{question:{snippet:5}}}
  assert.match(suggestion([{question:'why?'}],true,'developer',rng,stats),/引用/)
  assert.doesNotMatch(suggestion([{question:'why?'}],false,'developer',rng,stats),/引用/)
})

test('分离角色上下文；评审退回后重写；下一轮只能继承已接受的发言',async()=>{
  const calls=[]
  const model=async(text,id)=>{
    calls.push(id)
    assert.doesNotMatch(text,/隐藏计划|完整输出/)
    if(id==='U'){
      assert.match(text,/自己写分行器/)
      assert.doesNotMatch(text,/助手补丁|评审私有反馈/)
      if(calls.length===7){
        assert.match(text,/已采纳的问题|用户补丁/)
        assert.doesNotMatch(text,/作废的提问/)
        assert.match(text,/上轮检查失败/)
      }
      return {question:calls.length===1?'作废的提问':calls.length===4?'已采纳的问题':'新追问'}
    }
    if(id==='A'){
      if(calls.length===5)assert.match(text,/评审私有反馈/)
      return {answer:'先观察输入',summary:'看样本'}
    }
    return {accept:calls.length!==3,reason:'评审私有反馈'}
  }
  const input=[row,{...row,key:'R02',author:'用户',patch:'用户补丁'}]
  const result=await rewrite(input,config,model)
  assert.equal(calls.join(''),'UARUARUAR')
  assert.equal(result.rows[0].review.retries.length,1)
  assert.equal(result.rows[0].question,'已采纳的问题')
  assert.equal(result.rows[0].result,row.result)
  assert.equal(row.answer,'原始答复')
})

test('即使评审放行，失败轮宣称全部通过仍会被拦截并回退',async()=>{
  const model=async(_,id)=>({U:{question:'新问题'},A:{answer:'全部通过',summary:'均正常'},R:{accept:true,reason:'忽略了退出码'}}[id])
  const result=await rewrite([row],{...config,profile:'student'},model)
  assert.equal(result.rows[0].answer,row.answer)
  assert.equal(result.rows[0].review.fallback,true)
  assert.equal(result.rows[0].review.retries.length,2)
  assert.equal(inspect({...row,result:null,answer:'测试通过'}).length,1)
})

test('离线构造失败变体，排除等价改动与不相关的失败，原文件保持不变',()=>{
  const before=fs.readFileSync('examples/source/lines.cjs')
  const variants=JSON.parse(fs.readFileSync('examples/variants.json','utf8'))
  variants.push({...variants[0],expectFailure:'unrelated failure'})
  const results=probe('examples/source','examples/check.cjs',variants)
  assert.deepEqual(results.map(x=>x.accepted),[true,true,false,false])
  assert.equal(results[2].write,undefined)
  assert.deepEqual(fs.readFileSync('examples/source/lines.cjs'),before)
})

test('session 命令写独立提案和审阅页，保留原始资料',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'review-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const dir=path.join(temp,'demo')
  function run(...args){
    const p=spawnSync(process.execPath,args,{encoding:'utf8'})
    assert.equal(p.status,0,p.stderr)
  }
  run('studio/main.mjs','build','examples/source','examples/story.json',dir,'examples/check.cjs')
  const original=fs.readFileSync(dir+'/review.html')
  fs.writeFileSync(dir+'/01-dialogue.md','手动校订')
  fs.writeFileSync(temp+'/profile.json',JSON.stringify(config))
  const adapter='globalThis.fetch=async(url,opts)=>{const {model}=JSON.parse(opts.body);return Response.json({response:JSON.stringify({U:{question:"新提问"},A:{answer:"新回答",summary:"摘要"},R:{accept:true,reason:"核对完成"}}[model])})}'
  const dest=path.join(temp,'proposal.json')
  run('--import','data:text/javascript,'+encodeURIComponent(adapter),'studio/main.mjs','session',dir,temp+'/profile.json',dest)
  const {edits}=JSON.parse(fs.readFileSync(dest,'utf8'))
  assert.equal(edits.length,7)
  assert.equal(edits[0].answer,'新回答')
  assert.equal(edits[1].review.fallback,true)
  assert.match(fs.readFileSync(dest+'.html','utf8'),/新提问/)
  assert.deepEqual(fs.readFileSync(dir+'/review.html'),original)
  assert.equal(fs.readFileSync(dir+'/01-dialogue.md','utf8'),'手动校订')
})
