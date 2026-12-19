import test from 'node:test'
import assert from 'node:assert/strict'
import {aggregate,signal,suggestion} from '../studio/behavior.mjs'
import {rewrite,inspect,session,checkRewrite} from '../studio/session.mjs'
import {askModel} from '../studio/story.mjs'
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
  assert.equal(inspect({...row,result:null,process:'重跑整套离线用例。'}).length,1)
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
  const adapter=String.raw`globalThis.fetch=async(url,opts)=>{
    const {model,prompt}=JSON.parse(opts.body)
    const {reference}=JSON.parse(prompt.split("\n").at(-1))
    return Response.json({response:JSON.stringify({U:{question:"新提问"},A:{answer:"新回答 "+reference,summary:"摘要"},R:{accept:true,reason:"核对完成"}}[model])})
  }`
  const dest=path.join(temp,'proposal.json')
  run('--import','data:text/javascript,'+encodeURIComponent(adapter),'studio/main.mjs','session',dir,temp+'/profile.json',dest)
  const {edits}=JSON.parse(fs.readFileSync(dest,'utf8'))
  assert.equal(edits.length,7)
  assert.match(edits[0].answer,/^新回答 .*for \(const line/)
  assert.equal(edits[1].review.fallback,true)
  assert.match(fs.readFileSync(dest+'.html','utf8'),/新提问/)
  assert.deepEqual(fs.readFileSync(dir+'/review.html'),original)
  assert.equal(fs.readFileSync(dir+'/01-dialogue.md','utf8'),'手动校订')
})

test('本机适配器按角色传入字段约束，不能把访问令牌发送给 Ollama',async t=>{
  const previous=process.env.REPLAY_LOCAL_KEY
  process.env.REPLAY_LOCAL_KEY='local-test'
  t.after(()=>{if(previous===undefined)delete process.env.REPLAY_LOCAL_KEY;else process.env.REPLAY_LOCAL_KEY=previous})
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    const payload=JSON.parse(request.body)
    if(url.includes('18081')){
      assert.equal(request.headers.Authorization,'Bearer local-test')
      assert.deepEqual(payload.response_format.json_schema.schema.required,['reason','accept'])
      assert.equal(payload.model,'qwen3-4b')
      return Response.json({choices:[{message:{content:'{"accept":true,"reason":"核对通过"}'}}]})
    }
    assert(!request.headers.Authorization)
    return Response.json({response:'{}'})
  })
  assert((await askModel('test','llama:qwen3-4b',{reason:'string',accept:'boolean'})).accept)
  await askModel('test','ollama')
})

test('中断后从已接受的轮次继续，拒绝把旧进度用于不同配置',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resume-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const cfg=dir+'/config.json',dest=dir+'/proposal.json'
  fs.writeFileSync(cfg,JSON.stringify(config))
  for(const key of ['R01','R02']){
    const base=dir+'/rounds/'+key
    fs.mkdirSync(base,{recursive:true})
    fs.writeFileSync(base+'/record.json',JSON.stringify({...row,key,question:'请看第'+Number(key.slice(1))+'段'}))
    fs.writeFileSync(base+'/changes.patch','')
  }
  let count=0
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    count++
    if(count===4)throw Error('连接中断')
    const {model,prompt}=JSON.parse(opts.body)
    if(count===5)assert.match(prompt,/提问1/)
    return Response.json({response:JSON.stringify({U:{question:count===1?'提问1':'提问2'},A:{answer:'答复',summary:'结论'},R:{accept:true,reason:'与证据相符'}}[model])})
  })
  await assert.rejects(session(dir,cfg,dest),/连接中断/)
  assert(fs.existsSync(dest+'.partial'))
  fs.writeFileSync(cfg,JSON.stringify({...config,seed:1}))
  await assert.rejects(session(dir,cfg,dest),/配置已改变/)
  fs.writeFileSync(cfg,JSON.stringify(config))
  const result=await session(dir,cfg,dest)
  assert.equal(count,7)
  assert.deepEqual(result.map(x=>x.question),['提问1','提问2'])
  assert(!fs.existsSync(dest+'.partial'))
})

test('评审只照抄占位词或用户改写漏掉行内代码时不放行',async()=>{
  for(const reason of ['依据','检查过了']){
    const model=async(_,id)=>({U:{question:'新问题'},A:{answer:'答复',summary:'说明'},R:{accept:true,reason}}[id])
    const question=reason==='依据'?'原问题':'应该用 '+String.fromCharCode(96)+'pop()'+String.fromCharCode(96)+' 吗？'
    const result=await rewrite([{...row,question}],config,model)
    assert.equal(result.rows[0].review.fallback,true)
  }
})

test('问答分别核对完整数值、次数、符号和单位',()=>{
  for(const key of ['question','answer']){
    const original={question:'读 2 KB',answer:'取 2 KB'}
    for(const value of ['20 KB','-2 KB','2.5 KB','2 MB','2 KB 和 2 KB']){
      const candidate={...original,[key]:original[key].replace('2 KB',value)}
      assert.match(checkRewrite(original,candidate,{history:[]}).join(),/数值/)
    }
    assert.deepEqual(checkRewrite(original,{...original,[key]:'看看 2KB'},{history:[]}),[])
  }
})

test('拒绝未见过的代码和丢失的输入值，允许引用用户补丁',()=>{
  const original={question:'为什么读到 00 00？',answer:'检查偏移'}
  const candidate={...original,question:'为什么读到 00 00？ \x60self.ui.widget.show()\x60'}
  assert.match(checkRewrite(original,candidate,{history:[]})[0],/未见过/)
  assert.deepEqual(checkRewrite(original,candidate,{history:[],submission:'+ self.ui.widget.show()'}),[])
  assert.match(checkRewrite(original,{...original,question:'为什么？'},{history:[]})[0],/数值/)
})
