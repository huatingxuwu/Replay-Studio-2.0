import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {nextTurn,visibleState,rolePrompt} from '../studio/turn.mjs'
import {evaluate} from '../project-replay/scripts/evidence.mjs'

test('Go 失败可定位到测试行，普通 stdout 和编译错误不能充当复现',()=>{
  const point='case_test.go:12: got 0 want 1'
  const row=output=>({phase:'复现',expectFailure:'got 0 want 1',
    result:{code:1,output,stdoutLength:output.length,observation:'FAIL'}})
  const r=row('    '+point+'\r\n--- FAIL: TestRange (0.00s)\r\nFAIL')
  evaluate(r)
  assert.equal(r.result.detail,point)
  for(const text of [point+'\nFAIL',point+'\n[build failed]\nFAIL','got 0 want 1\n--- FAIL: TestRange (0.00s)\nFAIL'])
    assert.throws(()=>evaluate(row(text)),/指定用例不符/)
})

test('Python 断言摘要保留失败参数，能区分同一行上的不同用例',()=>{
  const row=value=>({phase:'复现',result:{code:1,observation:'',
    output:'assert got == want\nAssertionError: '+value}})
  const first=row('case A'),second=row('case B')
  evaluate(first)
  evaluate(second,first)
  assert.match(second.result.detail,/assert got == want.*case B/)
  assert.equal(second.result.changedFailure,true)
})

const cli=fileURLToPath(new URL('../project-replay/scripts/replay.mjs',import.meta.url))
function workspace(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'replay-check-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function put(file,data){
  fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data))
}
function invoke(cwd,...args){
  return spawnSync(process.execPath,args,{cwd,encoding:'utf8'})
}
test('跳过末尾修复时对实际末轮验收',t=>{
  const root=workspace(t),out=root+'/out'
  const story=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  story.rounds[3].write=story.rounds[5].write
  story.rounds.push(story.rounds.splice(5,1)[0])
  put(root+'/story.json',story)
  const p=invoke('.','studio/main.mjs','build','examples/source',root+'/story.json',out,'examples/check.cjs')
  assert.equal(p.status,0,p.stderr)
  assert.equal(invoke(out,cli,'verify').status,0)
})

test('末版不匹配时保留审阅页并返回失败',t=>{
  const root=workspace(t),out=root+'/out'
  const story=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  Object.assign(story.rounds.at(-1),{author:'AI',write:{'extra.txt':'unexpected'}})
  put(root+'/story.json',story)
  const p=invoke('.','studio/main.mjs','build','examples/source',root+'/story.json',out,'examples/check.cjs')
  assert.equal(p.status,1)
  assert.match(fs.readFileSync(out+'/review.html','utf8'),/extra.txt/)
})

test('正确实现自动改走通过分支，不出现错误叙述或修复补丁',t=>{
  const root=workspace(t),out=path.join(root,'out')
  const story=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  story.rounds[3].write=story.rounds[5].write
  put(root+'/story.json',story)
  const p=invoke('.', 'studio/main.mjs','build','examples/source',root+'/story.json',out,'examples/check.cjs')
  assert.equal(p.status,0,p.stderr)
  assert.equal(fs.readdirSync(out+'/rounds').length,6)
  const record=JSON.parse(fs.readFileSync(out+'/rounds/R05/record.json','utf8'))
  assert.equal(record.phase,'未复现')
  const edit=(sourceRound,onPass,fields)=>({storyHash:record.storyHash,sourceRound,onPass,fields})
  const apply=(edits,script=root+'/story.json')=>{
    put(root+'/edits.json',edits)
    return invoke('.','studio/main.mjs','revise',script,root+'/edits.json',root+'/new.json')
  }
  const final=JSON.parse(fs.readFileSync(out+'/rounds/R06/record.json','utf8'))
  assert.equal(final.sourceRound,7)
  assert.notEqual(apply([edit(5,true,{write:'禁止修改代码'})]).status,0)
  const edits=[edit(5,true,{question:'改过的分支问题'}),edit(7,false,{answer:'改过的最后答复'})]
  assert.equal(apply(edits).status,0)
  assert.notEqual(apply(edits).status,0)
  assert.match(apply(edits,root+'/new.json').stderr,/剧本已变化/)
  const updated=JSON.parse(fs.readFileSync(root+'/new.json','utf8'))
  const expected=structuredClone(story)
  expected.rounds[4].onPass.question='改过的分支问题'
  expected.rounds[6].answer='改过的最后答复'
  assert.deepEqual(updated,expected)
  const rebuilt=invoke('.','studio/main.mjs','build','examples/source',root+'/new.json',root+'/rebuilt','examples/check.cjs')
  assert.equal(rebuilt.status,0,rebuilt.stderr)
  assert.match(fs.readFileSync(root+'/rebuilt/01-dialogue.md','utf8'),/改过的分支问题[\s\S]*改过的最后答复/)
  for(const file of ['01-dialogue.md','02-rounds.md','review.html','plan.md']){
    const text=fs.readFileSync(out+'/'+file,'utf8')
    assert(!text.includes('还真有个'))
    assert(!text.includes('怎么会重复呢'))
  }
  assert.equal(invoke(out,cli,'verify').status,0)
})

test('缺依赖、错误断言与修改验证脚本均不能冒充目标故障或修复',t=>{
  const dir=workspace(t)
  const result=invoke(dir,cli,'init',path.resolve('examples/source'))
  assert.equal(result.status,0,result.stderr)
  const driver=dir+'/driver.cjs'
  function save(phase,expectFailure){
    put(dir+'/next.json',{type:phase||'计划',question:'问',answer:'答',summary:'摘要',note:'未来目标',process:'过程',
      issue:phase?'A':'',phase,test:expectFailure?[process.execPath,driver]:[],testFiles:['check.js'],expectFailure})
    return invoke(dir,cli,'save')
  }
  assert.equal(save('').status,0)
  put(dir+'/work/check.js','throw Error("test")')
  put(dir+'/work/app.js','module.exports=1')
  assert.equal(save('引入').status,0)
  put(driver,"require('./missing.cjs')")
  assert.match(save('复现','missing.cjs').stderr,/运行错误/)
  const body="require('node:assert').equal(require(process.cwd()+'/app.js'),2,'case-A')"
  put(driver,body)
  assert.match(save('复现','case-B').stderr,/失败与指定用例不符/)
  assert.equal(save('复现','case-A').status,0)
  put(dir+'/work/app.js','module.exports=2')
  put(driver,'')
  assert.match(save('修复','case-A').stderr,/测试依据变化/)
  put(driver,body)
  put(dir+'/work/check.js','')
  assert.match(save('修复','case-A').stderr,/测试依据变化/)
  put(dir+'/work/check.js','throw Error("test")')
  assert.equal(save('修复','case-A').status,0)
})

test('两个角色只能看到当轮材料，模型提案不改工作区',async t=>{
  const root=workspace(t)
  fs.mkdirSync(root+'/rounds/R01',{recursive:true})
  fs.mkdirSync(root+'/work')
  put(root+'/plan.md','未来计划')
  put(root+'/work/app.js','const visible=1')
  put(root+'/rounds/R01/record.json',{question:'已有问题',answer:'已有回答',note:'未来剧透',test:['隐私路径'],result:{code:1,detail:'用例失败',output:'保密输出'}})
  const state=visibleState(root)
  for(const role of ['assistant','user']){
    const text=rolePrompt(state,role,'当前请求')
    assert.doesNotMatch(text,/未来计划|未来剧透|隐私路径|保密输出/)
    assert.match(text,/用例失败/)
    assert.match(text,/const visible/)
  }
  put(root+'/input','当前请求')
  t.mock.method(globalThis,'fetch',async()=>Response.json({response:JSON.stringify({answer:'改动建议',summary:'结论',write:{'app.js':'new'},test:['不要执行']})}))
  await nextTurn(root,'assistant',root+'/input',root+'/proposal','test')
  assert.equal(fs.readFileSync(root+'/work/app.js','utf8'),'const visible=1')
  assert(!('test' in JSON.parse(fs.readFileSync(root+'/proposal','utf8'))))
})
