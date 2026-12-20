import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {validate,prompt,generate,sourceFiles} from './story.mjs'
import {installed,plan as dependencyPlan,outline,locate} from './planner.mjs'
import {nextTurn} from './turn.mjs'
import {records,session} from './session.mjs'
import {aggregate} from './behavior.mjs'
import {probe,testRunner} from './probe.mjs'
import {simulate} from './simulate.mjs'
import {measure,benchmark,distribution,compareRounds} from './benchmark.mjs'

const cli=fileURLToPath(new URL('../project-replay/scripts/replay.mjs',import.meta.url))
const read=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
const json=file=>JSON.parse(read(file))
const storyId=story=>createHash('sha256').update(JSON.stringify(story)).digest('hex')

function revise(script,changes,dest){
  const story=json(script),edits=json(changes)
  assert(Array.isArray(edits)&&edits.length,'没有校订内容')
  const hash=storyId(story),seen=new Set()
  for(const {sourceRound,storyHash,onPass,fields} of edits){
    assert(hash===storyHash,'剧本已变化，请使用生成页面时的原剧本')
    assert(Number.isInteger(sourceRound)&&!seen.has(sourceRound)&&typeof onPass==='boolean','轮次重复或无效')
    seen.add(sourceRound)
    const round=story.rounds[sourceRound-1]
    const target=onPass?round?.onPass:round
    assert(target&&fields&&Object.keys(fields).length,'轮次或分支不存在')
    for(const [key,value] of Object.entries(fields)){
      assert(['question','answer','summary','note'].includes(key)&&typeof value==='string'&&value.trim(),'只接受非空文字校订')
      target[key]=value
    }
  }
  fs.writeFileSync(dest,JSON.stringify(story,null,2)+'\n',{flag:'wx'})
}

function engine(cwd,...argv) {
  const p=spawnSync(process.execPath,[cli,...argv],{cwd,encoding:'utf8'})
  if(argv[0]==='verify' && p.status===1 && p.stdout.includes('版本核对 ')){
    process.exitCode=1
    return '验收未通过\n\n'+p.stdout
  }
  assert.equal(p.status,0,p.stderr||p.stdout||String(p.error))
  return p.stdout
}
function build([source,script,out,check,...options],previewFile,simulation) {
  const checkChanges=options.includes('--check-changes')
  assert(!options.length || (checkChanges && options.length===1),'未知 build 参数')
  assert(check!=='--check-changes','--check-changes 前需提供可信测试驱动')
  const story=simulation?.story??json(script),storyHash=storyId(story)
  const {title,rounds}=story
  assert(typeof title==='string' && title.trim() && Array.isArray(rounds) && rounds.length>=2)
  const names=new Set()
  for(const [i,r] of rounds.entries()) {
    for(const key of ['question','process','summary','answer','note','type','author'])
      assert(typeof r[key]==='string' && r[key].trim(),'请检查第 '+(i+1)+' 轮 '+key)
    assert(!r.test && !r.result && !r.command && !r.testFiles,'剧本不能指定执行命令')
    if(r.onPass)assert(r.issue && r.phase==='复现','onPass 需要关联问题的复现轮')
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
  if(simulation)fs.writeFileSync(path.join(out,'story.json'),JSON.stringify(story,null,2))
  const plan=path.join(out,'plan.md')
  fs.writeFileSync(plan,'# '+title+'\n\n')
  const skipped=new Set()
  let saved=0
  for(const [i,r] of rounds.entries()) {
    if(r.issue && skipped.has(r.issue))continue
    for(const [name,content] of Object.entries(r.write)) {
      const dest=path.join(out,'work',name)
      if(content===null) fs.unlinkSync(dest)
      else {
        fs.mkdirSync(path.dirname(dest),{recursive:true})
        fs.writeFileSync(dest,content)
      }
    }
    const {type,question,summary,answer,note,author,issue='',phase='',expectFailure,onPass}=r
    const changed=Object.keys(r.write).length>0
    const last=!rounds.slice(i+1).some(next=>!skipped.has(next.issue))
    const shouldTest=phase==='复现'||phase==='修复'||last||(checkChanges&&changed)
    const test=check && shouldTest ? [process.execPath,path.resolve(check)] : []
    fs.writeFileSync(path.join(out,'next.json'),JSON.stringify({type,question,process:r.process,summary,answer,note,author,issue,phase,test,expectFailure,onPass,storyHash,sourceRound:i+1,review:simulation?.reviews[i]}))
    engine(out,'save')
    const key='R'+String(++saved).padStart(2,'0')
    const actual=json(path.join(out,'rounds',key,'record.json'))
    if(simulation&&test.length){
      const expected=simulation.checks[i]
      assert(actual.result.code===expected.code&&actual.result.observation===expected.observation&&actual.result.detail===expected.detail,'归档复测不一致 '+key)
    }
    if(actual.phase==='未复现')skipped.add(issue)
    fs.appendFileSync(plan,key+' · '+actual.type+' · '+actual.note+'\n\n')
    console.log(key,actual.type,actual.phase,actual.result?.detail??'')
  }
  const audit=engine(out,'verify',...(check?[]:['--source-only']))
  return review(out,{dest:previewFile,portable:Boolean(previewFile),audit})
}

async function dynamic(source,profile,out,driver,candidates){
  assert(candidates&&out&&!fs.existsSync(out),'simulate 源码目录 角色配置.json 新目录 驱动.cjs 候选.json')
  const files=sourceFiles(source),config=json(profile),variants=json(candidates)
  const digest=()=>storyId([files,config,variants,path.resolve(driver),read(driver)])
  const hash=digest(),partial=out+'.json.partial'
  const state=fs.existsSync(partial)?json(partial):{hash,saved:[]}
  assert(state.hash===hash,'输入已变化，请使用新的输出目录')
  const result=await simulate(files,config,variants,testRunner(driver),{
    saved:state.saved,save(turn){
      state.saved.push(turn)
      fs.writeFileSync(partial+'.tmp',JSON.stringify(state))
      fs.renameSync(partial+'.tmp',partial)
      console.log('通过评审',state.saved.length,turn.after?.code??'计划',turn.retries.length+' 次退回')
    }
  })
  assert(hash===digest()&&storyId(files)===storyId(sourceFiles(source)),'测试驱动或源码已变化')
  await build([source,null,out,driver,'--check-changes'],undefined,result)
  fs.writeFileSync(path.join(out,'simulation.json'),JSON.stringify({models:config.models,probes:result.probes,reviews:result.reviews},null,2))
  if(!process.exitCode)fs.unlinkSync(partial)
}

async function preview(source,script,dest,check,...options) {
  assert(dest && /\.html$/i.test(dest) && !fs.existsSync(dest),'请指定新的 .html 文件')
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-preview-'))
  try {
    await build([source,script,path.join(temp,'lesson'),check,...options],path.resolve(dest))
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
}

async function analyze(out,rows,required=false){
  if(!installed()&&!required)return {}
  try{
    const files=sourceFiles(path.join(out,'baseline'))
    const route=await dependencyPlan(files)
    await locate(route,rows,key=>sourceFiles(path.join(out,'rounds',key,'src')))
    return {route,work:distribution(rows,route),baseline:storyId(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0))}
  }catch(error){
    if(required)throw error
    console.warn('跳过可选依赖规划：'+error.message)
    return {}
  }
}

function newPage(dir,name){
  validate(name)
  assert(!name.includes('/')&&/\.html$/i.test(name)&&!fs.existsSync(path.join(dir,name)),'请指定新 HTML 文件名')
}

async function review(out,{rows=records(out),dest='review.html',portable=false,audit=engine(out,'status','--read-only'),analysis,comparison}={}) {
  assert(rows.length,'暂无已保存轮次')
  const {route,work}=analysis??await analyze(out,rows)
  for(const [i,row] of rows.entries())row.sizeHint=measure(row,work?.rounds[i]).hint
  const data={title:read(path.join(out,'plan.md')).split('\n')[0].replace(/^#\s*/,''),rows,audit,portable,route,comparison,
    workload:work?.rounds.map(({key,introduced,updated,groups},i)=>({key,introduced,updated,groups:rows[i].sizeHint?groups:[]}))}
  const html=read(new URL('review.html',import.meta.url)).replace('/*DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
  const file=path.resolve(out,dest)
  fs.writeFileSync(file,html,{flag:dest==='review.html'?'w':'wx'})
  console.log(audit,file)
}

const [action,...args]=process.argv.slice(2)
if(action==='plan'){
  const route=await dependencyPlan(sourceFiles(args[0]))
  const text=JSON.stringify(route,null,2)
  if(args[1])fs.writeFileSync(args[1],text+'\n',{flag:'wx'})
  else console.log(text)
}
else if(action==='prepare'){
  const files=sourceFiles(args[0])
  const route=installed()?outline(await dependencyPlan(files)):''
  fs.writeFileSync(args[1],prompt(files,args[2],args[3],route),{flag:'wx'})
}
else if(action==='generate') await generate(...args)
else if(action==='turn') await nextTurn(...args)
else if(action==='stats')console.log(JSON.stringify(aggregate(json(args[0])),null,2))
else if(action==='probe'){
  const [source,driver,variants,dest]=args
  assert(dest&&!fs.existsSync(dest),'请指定新结果文件')
  const results=probe(source,driver,json(variants))
  fs.writeFileSync(dest,JSON.stringify(results,null,2),{flag:'wx'})
  console.table(results.map(({name,accepted,reason})=>({name,accepted,reason})))
}
else if(action==='session'){
  const [dir,config,dest]=args
  if(fs.existsSync(dest+'.html'))throw Error('审阅页已存在')
  await review(dir,{rows:await session(dir,config,dest),dest:path.resolve(dest+'.html')})
}
else if(action==='audit'){
  const rows=records(args[0])
  const {rounds,findings,split}=benchmark(rows,(await analyze(args[0],rows)).work)
  console.log(JSON.stringify({rounds,findings,split},null,2))
}
else if(action==='bench'){
  assert(args.length,'请指定至少一个回放目录')
  const reports=[]
  for(const dir of args){
    const audit=engine(dir,'verify')
    const rows=records(dir)
    reports.push({dir,verified:!audit.startsWith('验收未通过'),...benchmark(rows,(await analyze(dir,rows)).work)})
  }
  console.log(JSON.stringify(reports,null,2))
}
else if(action==='compare'){
  const [oldDir,dir,dest]=args
  assert(oldDir&&dir,'compare 旧回放 新回放 [新页面.html]')
  if(dest)newPage(dir,dest)
  const versions=[]
  for(const folder of [oldDir,dir]){
    const rows=records(folder),audit=engine(folder,'verify')
    assert(!audit.startsWith('验收未通过'),folder+' '+audit)
    const analysis=await analyze(folder,rows,true)
    const {rounds,checkedChanges,changes,peak,peakIntroduced,located}=benchmark(rows,analysis.work)
    versions.push({analysis,rows,audit,summary:{rounds,checkedChanges,changes,peak,peakIntroduced,located}})
  }
  const [a,b]=versions
  assert(a.analysis.baseline===b.analysis.baseline,'成品文件或内容不同，无法按同一基准比较')
  const comparison={before:a.summary,after:b.summary,...compareRounds(a.analysis.work,b.analysis.work)}
  assert(comparison.matched,'两份回放没有可按文件和限定名匹配的函数')
  if(dest)await review(dir,{...b,dest,comparison})
  else console.log(JSON.stringify(comparison,null,2))
}
else if(action==='simulate') await dynamic(...args)
else if(action==='build') await build(args)
else if(action==='revise') revise(...args)
else if(action==='preview') await preview(...args)
else if(action==='review'){
  const [dir,name]=args
  if(name!==undefined)newPage(dir,name)
  await review(dir,{dest:name})
}
else if(action==='verify') console.log(engine(args[0],'verify'))
else if(action==='retest'){
  const [dir,key,...command]=args
  assert(dir&&key&&command.length,'retest 回放目录 R01 测试程序 [参数...]')
  const result=spawnSync(process.execPath,[cli,'retest',key,...command],{cwd:dir,stdio:'inherit'})
  if(result.error)throw result.error
  process.exitCode=result.status??1
}
else console.log('npm run demo\nnpm start -- plan 源码目录 [新路线.json]\nnpm start -- prepare 源码目录 prompt.txt "学习目标" [整数种子]\nnpm start -- generate prompt.txt 本地模型名 story.json\nnpm start -- preview 源码目录 story.json 新文件.html [可信测试驱动.cjs [--check-changes]]\nnpm start -- build 源码目录 story.json 新目录 [可信测试驱动.cjs [--check-changes]]\nnpm start -- turn 回放目录 user|assistant 输入文本 输出文件 [本地模型名]\nnpm start -- review 已有回放目录 [新文件名.html]\nnpm start -- verify 回放目录\nnpm start -- retest 回放目录 R01 测试程序 [参数...]\nnpm start -- compare 旧回放 新回放 [新文件名.html]\nnpm start -- bench 回放目录 [其他目录...]\nnpm start -- revise 原剧本.json revisions.json 新剧本.json\nnpm start -- audit 回放目录\nnpm start -- simulate 源码目录 角色配置.json 新目录 驱动.cjs 候选.json\nnpm start -- session 回放目录 角色配置.json 输出.json\nnpm start -- probe 源码目录 驱动.cjs 候选.json 结果.json\nnpm start -- stats DevGPT快照.json')
