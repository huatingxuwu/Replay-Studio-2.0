import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {writingPlan,chooser} from '../project-replay/scripts/voices.mjs'
import {prompt,validate,generate} from '../studio/story.mjs'
import {measure} from '../studio/benchmark.mjs'

test('按补丁块统计增删，排除文件头并提示大轮次中的函数',()=>{
  const patch='diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,149 @@\n-old\n+func (c *C) Step() {}\n'+'+x\n'.repeat(148)
  const result=measure({key:'R02',patch})
  assert.equal(result.added,149)
  assert.equal(result.removed,1)
  assert.match(result.hint,/Step/)
  assert.equal(measure({patch:'--- a/x\n+++ b/x\n'}).added,0)
})

function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function cli(...args){
  return spawnSync(process.execPath,['studio/main.mjs',...args],{encoding:'utf8'})
}
test('原始提示含写作规范、目标与源码',()=>{
  const text=prompt('examples/source','检查跨块换行')
  for(const fragment of ['检查跨块换行','具体情境','function* lines'])assert(text.includes(fragment))
})
test('拒绝越界路径和在模型输出中指定命令',t=>{
  for(const p of ['../escape','C:/x','a/../b','a\\b','/abs','.git/config','foo/.env','a/NUL.txt'])
    assert.throws(()=>validate(p))
  const dir=temp(t)
  const story=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  story.rounds[0].test=['node']
  fs.writeFileSync(dir+'/invalid.json',JSON.stringify(story))
  const r=cli('build','examples/source',dir+'/invalid.json',dir+'/replay')
  assert.match(r.stderr,/剧本不能指定执行命令/)
  assert(!fs.existsSync(dir+'/replay'))
})
test('本机模型适配器能读取模拟响应并保留原文件',async t=>{
  const dir=temp(t)
  const file=dir+'/story.json'
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.equal(url,'http://127.0.0.1:11434/api/generate')
    assert.equal(JSON.parse(request.body).model,'test')
    return Response.json({response:'{"rounds":[]}'})
  })
  await generate('examples/story.json','test',file)
  await assert.rejects(generate('examples/story.json','test',file),{code:'EEXIST'})
})
test('七轮示例保留失败、修复与只读版本',t=>{
  const out=temp(t)+'/日志'
  const r=cli('build','examples/source','examples/story.json',out,'examples/check.cjs')
  assert.equal(r.status,0,r.stderr)
  assert.match(r.stdout,/文件差异 无/)
  const get=n=>JSON.parse(fs.readFileSync(out+'/rounds/R0'+n+'/record.json','utf8'))
  assert.equal(get(2).author,'用户')
  assert.equal(get(2).result,null)
  assert.deepEqual(get(3).files,[])
  assert.match(get(5).result.output,/AssertionError/)
  assert(get(5).result.output.includes(JSON.stringify({actual:['ERROR','ERROR\r']}).slice(1,-1)))
  assert(get(6).result.output.includes(JSON.stringify({chunks:[' ERROR\nERROR\r\n'],actual:[' ERROR','ERROR'],expected:[' ERROR','ERROR']})))
  assert.equal(get(6).result.code,0)
  assert.equal(get(7).result.code,0)
  assert.equal(cli('review',out).status,0)
  const firstPage=fs.readFileSync(out+'/review.html','utf8')
  assert.equal(cli('review',out,'新版.html').status,0)
  assert.notEqual(cli('review',out,'新版.html').status,0)
  assert.notEqual(cli('review',out,'../其他.html').status,0)
  assert.equal(fs.readFileSync(out+'/review.html','utf8'),firstPage)
  const report=cli('bench',out)
  assert.equal(report.status,0,report.stderr)
  const [metrics]=JSON.parse(report.stdout)
  assert.equal(metrics.verified,true)
  assert.equal(metrics.reproduced,1)
  assert.equal(metrics.fixed,1)
  assert.equal(metrics.changes,3)
  assert.equal(metrics.checkedChanges,1)
  const retest=cli('retest',out,'R07',process.execPath,'-e',
    "require('fs').writeFileSync('extra.txt','test');require('./lines.cjs');process.exitCode=7")
  assert.equal(retest.status,7)
  assert(!fs.existsSync(out+'/rounds/R07/src/extra.txt'))
  assert.equal(get(7).result.code,0)
  assert.notEqual(cli('retest',out,'R07').status,0)
  assert.match(fs.readFileSync(out+'/review.html','utf8'),/ERROR/)
})
test('逐次检查只在有改动、复现或验收时运行指定驱动',t=>{
  const dir=temp(t)
  const args=['build','examples/source','examples/story.json',dir+'/out']
  assert.match(cli(...args,'--check-changes').stderr,/可信测试驱动/)
  const run=cli(...args,'examples/check.cjs','--check-changes')
  assert.equal(run.status,0,run.stderr)
  const results=Array.from({length:7},(_,i)=>JSON.parse(fs.readFileSync(
    dir+'/out/rounds/R0'+(i+1)+'/record.json','utf8')).result)
  assert.deepEqual(results.map(Boolean),[false,true,false,true,true,true,true])
  assert.equal(results[5].code,0)
})
test('没有测试驱动时只写源码并安全嵌入对话',t=>{
  const dir=temp(t)
  const story=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  story.rounds=story.rounds.slice(0,2)
  story.rounds[1].write={'lines.cjs':fs.readFileSync('examples/source/lines.cjs','utf8')}
  story.rounds[1].question='</script><script>alert(1)</script>'
  fs.writeFileSync(dir+'/text.json',JSON.stringify(story))
  const r=cli('build','examples/source',dir+'/text.json',dir+'/out')
  assert.equal(r.status,0,r.stderr)
  assert.match(r.stdout,/未通过或未运行/)
  assert(!fs.readFileSync(dir+'/out/review.html','utf8').includes(story.rounds[1].question))
})

test('单文件预览保留证据，成功和失败都清理临时版本，不覆盖原文件',t=>{
  const dir=temp(t),dest=path.join(dir,'预览.html')
  const run=(...args)=>spawnSync(process.execPath,['studio/main.mjs','preview','examples/source',
    'examples/story.json',dest,...args],{encoding:'utf8',env:{...process.env,TMPDIR:dir,TEMP:dir,TMP:dir}})
  assert.notEqual(run('--check-changes').status,0)
  assert.deepEqual(fs.readdirSync(dir),[])
  const result=run('examples/check.cjs','--check-changes')
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(fs.readdirSync(dir),['预览.html'])
  const html=fs.readFileSync(dest,'utf8')
  const data=JSON.parse(html.match(/<script id="data"[^>]*>(.*?)<\/script>/s)[1])
  assert.equal(data.portable,true)
  assert.equal(data.rows.length,7)
  assert(data.rows[1].patch && data.rows[1].result)
  assert.equal(data.rows[5].result.code,0)
  assert.notEqual(run().status,0)
  assert.equal(fs.readFileSync(dest,'utf8'),html)
})

test('固定种子可重放，切换种子只改变候选方向',()=>{
  assert.equal(prompt('examples/source','日志',42),prompt('examples/source','日志','42'))
  assert.notEqual(writingPlan(42),writingPlan(2026))
  for(const seed of [0,42,2026,4294967295]){
    const plan=writingPlan(seed)
    for(const name of ['不同意见','返工','动手','日常交流']){
      const options=plan.split('\n').find(line=>line.startsWith(name+'：')).split('：')[1].split('、')
      assert.equal(new Set(options).size,2)
    }
  }
  assert.throws(()=>chooser(-1))
  assert.throws(()=>chooser(1).pick([]))
})
