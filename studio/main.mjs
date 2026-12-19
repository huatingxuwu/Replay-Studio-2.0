import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {validate,prompt,generate} from './story.mjs'

const cli=fileURLToPath(new URL('../project-replay/scripts/replay.mjs',import.meta.url))
const read=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
const json=file=>JSON.parse(read(file))

function engine(cwd,...argv) {
  const p=spawnSync(process.execPath,[cli,...argv],{cwd,encoding:'utf8'})
  assert.equal(p.status,0,p.stderr||p.stdout||String(p.error))
  return p.stdout
}
function build(source,script,out,check) {
  const {title,rounds}=json(script)
  assert(typeof title==='string' && title.trim() && Array.isArray(rounds) && rounds.length>=2)
  const names=new Set()
  for(const [i,r] of rounds.entries()) {
    for(const key of ['question','process','summary','answer','note','type','author'])
      assert(typeof r[key]==='string' && r[key].trim(),'请检查第 '+(i+1)+' 轮 '+key)
    assert(!r.test && !r.result && !r.command,'剧本不能指定执行命令')
    assert(r.write && typeof r.write==='object' && !Array.isArray(r.write))
    if(!i) assert(r.type==='计划' && !Object.keys(r.write).length)
    for(const [name,content] of Object.entries(r.write)) {
      validate(name)
      if(content===null) assert(names.delete(name),'删除了不存在的文件')
      else { assert(typeof content==='string'); names.add(name) }
    }
    if(r.phase==='复现'||r.phase==='修复') assert(check,'实测阶段需要指定已审阅的测试驱动')
  }
  fs.mkdirSync(out)
  engine(out,'init',path.resolve(source))
  fs.writeFileSync(path.join(out,'plan.md'),'# '+title+'\n\n'+rounds.map((r,i)=>(i+1)+'. '+r.type+' · '+r.note).join('\n'))
  for(const [i,r] of rounds.entries()) {
    for(const [name,content] of Object.entries(r.write)) {
      const dest=path.join(out,'work',name)
      if(content===null) fs.unlinkSync(dest)
      else {
        fs.mkdirSync(path.dirname(dest),{recursive:true})
        fs.writeFileSync(dest,content)
      }
    }
    const {type,question,summary,answer,note,author,issue='',phase=''}=r
    const test=check && (phase==='复现'||phase==='修复'||i===rounds.length-1) ? [process.execPath,path.resolve(check)] : []
    fs.writeFileSync(path.join(out,'next.json'),JSON.stringify({type,question,process:r.process,summary,answer,note,author,issue,phase,test}))
    console.log('保存第 '+(i+1)+' 轮 · '+type)
    engine(out,'save')
  }
  review(out)
}

function review(out) {
  const audit=engine(out,'status')
  const folder=path.join(out,'rounds')
  const rows=fs.readdirSync(folder).sort((a,b)=>Number(a.slice(1))-Number(b.slice(1))).map(key=>{
    const base=path.join(folder,key)
    return {...json(path.join(base,'record.json')),key,patch:read(path.join(base,'changes.patch'))}
  })
  assert(rows.length,'暂无已保存轮次')
  const data={title:read(path.join(out,'plan.md')).split('\n')[0].replace(/^#\s*/,''),rows,audit}
  const html=read(new URL('review.html',import.meta.url)).replace('/*DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
  const file=path.resolve(out,'review.html')
  fs.writeFileSync(file,html)
  console.log(audit,file)
}

const [action,...args]=process.argv.slice(2)
if(action==='prepare') fs.writeFileSync(args[1],prompt(args[0],args[2],args[3]),{flag:'wx'})
else if(action==='generate') await generate(...args)
else if(action==='build') build(...args)
else if(action==='review') review(...args)
else console.log('npm run demo\nnpm start -- prepare 源码目录 prompt.txt "学习目标" [整数种子]\nnpm start -- generate prompt.txt 本地模型名 story.json\nnpm start -- build 源码目录 story.json 新目录 [可信测试驱动.cjs]\nnpm start -- review 已有回放目录')
