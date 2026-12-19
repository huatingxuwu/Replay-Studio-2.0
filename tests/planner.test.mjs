import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {installed,plan,locate,outline} from '../studio/planner.mjs'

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
