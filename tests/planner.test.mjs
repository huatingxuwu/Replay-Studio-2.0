import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {installed,plan,locate,outline} from '../studio/planner.mjs'
import {distribution,compareRounds,measure} from '../studio/benchmark.mjs'

const optional={skip:!installed()&&'需要安装可选语法解析器'}
const step=(route,name)=>route.steps.find(s=>s.members.some(m=>m.name===name))

test('Go 从模块路径、接收者及构造函数推断依赖，入口在后',optional,async()=>{
  const files={
    'go.mod':'module sample',
    'core/tasks.go':'package core\ntype Worker struct{}\nfunc (w *Worker) Run(){w.step()}\nfunc (w Worker) step(){}\nfunc New() *Worker{return &Worker{}}',
    'cmd/main.go':'package main\nimport c "sample/core"\nfunc main(){ w:=c.New(); go w.Run() }'
  }
  const r=await plan(files)
  assert.deepEqual(step(r,'Worker.Run').needs,[step(r,'Worker.step').id])
  assert.deepEqual(new Set(step(r,'main').needs),new Set([step(r,'New').id,step(r,'Worker.Run').id]))
  assert(r.steps.every(s=>s.needs.every(id=>id<s.id)))
  assert.deepEqual(await plan(Object.fromEntries(Object.entries(files).reverse())),r)
})

test('Python 局部互递归保持同组，字符串与注释不算调用',optional,async()=>{
  const r=await plan({
    'a.py':'from data import read as get\ndef analyze():\n def block(): return parse()\n def parse(): return block() or get()\n return block()\ndef quiet(): return "analyze()" # get()',
    'data.py':'def read(): pass','bad.py':'def missing(:'
  })
  const group=step(r,'analyze.block')
  assert.equal(group,step(r,'analyze.parse'))
  assert(group.recursive)
  assert.deepEqual(group.needs,[step(r,'read').id])
  assert.deepEqual(step(r,'quiet').needs,[])
  assert.deepEqual(r.skipped,['bad.py'])
  assert.match(outline(r),/递归/)
})

test('同名函数按文件定位，追踪初次出现而非最后改动',optional,async()=>{
  const files={'a.ts':'export const read=()=>1','b.js':'function read(){}',
    'app.ts':'import {read as get} from "./a"; function run(){return get()}'}
  const r=await plan(files)
  const byFile=file=>r.steps.find(s=>s.members[0].file===file)
  assert.deepEqual(step(r,'run').needs,[byFile('a.ts').id])
  const rows=[{key:'R01',files:[]},{key:'R02',files:['+ a.ts','+ b.js']},{key:'R03',files:['M a.ts','+ app.ts']}]
  await locate(r,rows,key=>key==='R02'?{'a.ts':'const x=1','b.js':files['b.js']}:files)
  assert.equal(byFile('a.ts').members[0].first,'R03')
  assert.equal(byFile('b.js').members[0].first,'R02')
})

test('静态 require 和 Python 模块别名可以定位，动态路径不猜测',optional,async()=>{
  const r=await plan({
    'lib.js':'function read(){} function run(){}',
    'main.js':'const {read:get}=require("./lib");const lib=require("./lib");const other=require(file);function start(){get();lib.run()} function unknown(){other.read()}',
    'tasks.py':'def poll(): pass','app.py':'import tasks as t\ndef check(): t.poll()'
  })
  assert.equal(step(r,'start').needs.length,2)
  assert.deepEqual(step(r,'unknown').needs,[])
  assert.deepEqual(step(r,'check').needs,[step(r,'poll').id])
})

test('追踪函数正文变化，行号移动不重复计数，删除后重新出现计为修改',optional,async()=>{
  const files=['def f(): return 1','\n\ndef f(): return 1','def f(): return 2','', 'def f(): return 2']
  const rows=files.map((_,i)=>({key:'R0'+(i+1),files:[(i===3?'- ':i===0||i===4?'+ ':'M ')+'a.py']}))
  const route=await plan({'a.py':files.at(-1)})
  await locate(route,rows,k=>({'a.py':files[Number(k.slice(1))-1]}))
  assert.deepEqual(route.steps[0].members[0].updates,['R03','R05'])
  const work=distribution(rows,route)
  assert.deepEqual(work.rounds.map(x=>[x.introduced,x.updated]),[[1,0],[0,0],[0,1],[0,0],[0,1]])
  assert.match(measure({patch:'@@ -1 +1 @@\n'+'+a\n'.repeat(150)},work.rounds[2]).hint,/回归用例/)
})

test('比较同一成品的轮次拆分，按文件区分同名函数',optional,async()=>{
  const files={'a.py':'def read(): pass','b.py':'def read(): pass'}
  const route=await plan(files)
  const old=[{key:'R02',files:['+ a.py','+ b.py']}]
  const next=[{key:'R02',files:['+ a.py']},{key:'R03',files:['+ b.py']}]
  await locate(route,old,()=>files)
  const a=distribution(old,route)
  await locate(route,next,()=>files)
  const b=distribution(next,route)
  const result=compareRounds(a,b)
  assert.equal(a.peak.count,2)
  assert.equal(b.peak.count,1)
  assert.deepEqual(result.links.map(l=>[l.from,l.to,l.functions[0].file]),[['R02','R02','a.py'],['R02','R03','b.py']])
})

test('compare 只接受通过核验的同基准回放且不覆盖对照页',optional,t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'compare-'))
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  const run=(...args)=>spawnSync(process.execPath,['studio/main.mjs',...args],{encoding:'utf8'})
  const {rounds}=JSON.parse(fs.readFileSync('examples/story.json','utf8'))
  const source=tmp+'/src',script=tmp+'/story.json',check=tmp+'/check.cjs'
  fs.mkdirSync(source)
  fs.writeFileSync(check,"require(process.cwd()+'/index.js')")
  for(const label of ['a','b','c']){
    const code='function read(){return '+(label==='c'?2:1)+'}'
    fs.writeFileSync(source+'/index.js',code)
    const change={...rounds[1],write:{'index.js':code}}
    const steps=label==='a'?[rounds[0],change]:[rounds[0],rounds[2],change]
    fs.writeFileSync(script,JSON.stringify({title:label,rounds:steps}))
    const r=run('build',source,script,tmp+'/'+label,check)
    assert.equal(r.status,0,r.stderr)
  }
  const args=['compare',tmp+'/a',tmp+'/b','比较.html']
  assert.equal(run(...args).status,0)
  const page=fs.readFileSync(tmp+'/b/比较.html','utf8')
  assert.match(page,/"from":"R02","to":"R03"/)
  assert.notEqual(run(...args).status,0)
  assert.match(run('compare',tmp+'/a',tmp+'/c').stderr,/同一基准/)
  fs.writeFileSync(tmp+'/a/rounds/R02/changes.patch','')
  assert.match(run('compare',tmp+'/a',tmp+'/b').stderr,/补丁不符/)
})

test('命令行显式规划、准备剧本和离线预览共用同一份函数路线',optional,t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'planning-'))
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  function run(...args){
    return spawnSync(process.execPath,['studio/main.mjs',...args],{encoding:'utf8'})
  }
  const file=tmp+'/路线.json'
  const p=run('plan','examples/source',file)
  assert.equal(p.status,0,p.stderr)
  assert.notEqual(run('plan','examples/source',file).status,0)
  const route=JSON.parse(fs.readFileSync(file,'utf8'))
  assert.equal(step(route,'lines').members[0].line,1)
  assert.equal(run('prepare','examples/source',tmp+'/prompt.txt').status,0)
  assert(fs.readFileSync(tmp+'/prompt.txt','utf8').includes(outline(route)))
  const v=run('preview','examples/source','examples/story.json',tmp+'/page.html','examples/check.cjs')
  assert.equal(v.status,0,v.stderr)
  const data=JSON.parse(fs.readFileSync(tmp+'/page.html','utf8').match(/<script id="data"[^>]*>(.*?)<\/script>/s)[1])
  assert.equal(step(data.route,'lines').members[0].first,'R02')
})
