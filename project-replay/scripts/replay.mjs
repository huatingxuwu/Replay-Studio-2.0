import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {evaluate,testIdentity} from './evidence.mjs'

const [cmd, arg, ...args] = process.argv.slice(2)
const read = p => JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const write = (p,x) => fs.writeFileSync(p,JSON.stringify(x,null,2))
const id = n => 'R'+String(n).padStart(2,'0')
const version = n => n ? 'rounds/'+id(n)+'/src' : 'empty'
function copy(from,to) {
  const stat = fs.lstatSync(from)
  assert(!stat.isSymbolicLink())
  if(stat.isFile()) return fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL)
  assert(stat.isDirectory())
  fs.mkdirSync(to)
  for(const name of fs.readdirSync(from)) copy(path.join(from,name),path.join(to,name))
}
function files(root) {
  const list = []
  function walk(dir) {
    const stat = fs.lstatSync(dir)
    assert(!stat.isSymbolicLink(),'禁止链接 '+dir)
    assert(!/^(\.git|node_modules|\.venv|__pycache__|\.env(?!\.example$).*|.*\.(pem|key|pfx))$/i.test(path.basename(dir)), '请移除敏感文件或依赖 '+dir)
    if(stat.isDirectory()) for(const name of fs.readdirSync(dir)) walk(path.join(dir,name))
    else {
      assert(stat.isFile())
      list.push(path.relative(root,dir).split(path.sep).join('/'))
    }
  }
  walk(root)
  return list.sort()
}
function changes(a,b) {
  const before = new Set(files(a)), after = new Set(files(b))
  const out = []
  for(const f of new Set([...before,...after])) {
    if(!before.has(f)) out.push('+ '+f)
    else if(!after.has(f)) out.push('- '+f)
    else if(!fs.readFileSync(a+'/'+f).equals(fs.readFileSync(b+'/'+f))) out.push('M '+f)
  }
  return out
}
function init() {
  assert(!fs.readdirSync('.').length,'请在空目录初始化')
  const source = fs.realpathSync(arg)
  assert(!fs.realpathSync(".").startsWith(source+path.sep),"基准不能包含回放目录")
  const list = files(source)
  assert(list.length,'基准不能为空')
  copy(source,'baseline')
  for(const dir of ['rounds','work','empty']) fs.mkdirSync(dir)
  fs.writeFileSync('plan.md','# 回放路线\n')
  draft('计划')
}
function draft(type='') {
  write('next.json',{type,question:'',process:'',answer:'',summary:'',note:'',test:[],issue:'',phase:''})
}
function runTest(argv,source='work') {
  if(!argv.length) return null
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'replay-'))
  try {
    copy(source,temp+'/src')
    const r = spawnSync(argv[0],argv.slice(1),{cwd:temp+'/src',encoding:'utf8',timeout:60000,windowsHide:true})
    if(r.error) throw r.error
    assert(r.status!==null,'测试异常终止')
    const observation=r.stdout.trim().split(/\r*\n/).at(-1).slice(0,500)
    return {code:r.status,output:r.stdout+r.stderr,stdoutLength:r.stdout.length,observation}
  } finally { fs.rmSync(temp,{recursive:true,force:true}) }
}
function patchFor(prev,cwd) {
  const diff=spawnSync('git',['-c','core.autocrlf=false','-c','core.quotePath=false','diff','--no-index','--binary','--no-ext-diff','--',prev,'work'],{cwd,maxBuffer:32*1024*1024})
  assert([0,1].includes(diff.status),String(diff.error||diff.stderr))
  return diff.stdout
}

function verifyHistory(history) {
  const issues=[]
  // 用原来的相对路径重新生成补丁，不触碰实际工作区。
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'replay-verify-'))
  try {
    fs.mkdirSync(path.join(temp,'empty'))
    for(const [i,r] of history.entries()){
      const key=id(i+1),prev=version(i),src=version(i+1)
      const actual=changes(prev,src)
      if(JSON.stringify(actual)!==JSON.stringify(r.files))issues.push(key+' 文件清单不符')
      copy(src,path.join(temp,'work'))
      if(!patchFor(prev,temp).equals(fs.readFileSync('rounds/'+key+'/changes.patch')))issues.push(key+' 补丁不符')
      fs.rmSync(path.join(temp,prev),{recursive:true})
      fs.mkdirSync(path.dirname(path.join(temp,src)),{recursive:true})
      fs.renameSync(path.join(temp,'work'),path.join(temp,src))
    }
    const pending=changes(version(history.length),'work')
    if(pending.length)issues.push('未归档 '+pending.join(', '))
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
  return issues
}

function save(history) {
  const n = history.length+1, prev = version(n-1), dir = 'rounds/'+id(n)
  const r = read('next.json')
  for(const key of ['type','question','process','answer','summary','note'])
    assert(typeof r[key]==='string' && r[key].trim(),'缺少 '+key)
  assert(Array.isArray(r.test) && r.test.every(s=>typeof s==='string'))
  r.files = changes(prev,'work')
  r.author ??= r.files.length ? 'AI' : '无'
  assert((r.files.length ? ['用户','AI','共同'] : ['无']).includes(r.author),'代码贡献与变更不一致')
  if(n===1) assert(r.type==='计划' && !r.files.length && !r.test.length,'第一轮只能计划')
  assert(Boolean(r.issue)===Boolean(r.phase),'issue 与 phase 应同时填写')
  const past = history.filter(x=>x.issue===r.issue)
  if(r.issue) {
    const allowed = new Map([['引入',['复现']],['复现',['复现','修复']]])
    assert((past.length ? allowed.get(past.at(-1).phase)??[] : ['引入']).includes(r.phase),'问题阶段错误')
    if(r.phase!=='引入') assert(r.test.length,'需提供回归命令')
    if(r.phase==='修复') {
      assert(past.at(-1).phase==='复现' && r.files.length,'先复现再修复')
    }
  }
  assert(!r.onPass || r.phase==='复现','onPass 只能用于复现轮')
  delete r.identity
  if(r.test.length){
    r.identity=testIdentity(r.test,r.testFiles)
    const previous=past.at(-1)
    if(r.issue && previous?.phase==='复现'){
      assert.deepEqual(r.test,previous.test,'请使用相同测试命令')
      assert(previous.identity,'旧记录缺少测试摘要，请从复现前一轮分支重跑')
      assert.equal(r.identity.id,previous.identity.id,'测试依据变化，请从首次复现前分支重跑')
    }
  }
  const patch=patchFor(prev)
  r.result = runTest(r.test)
  if(r.result)evaluate(r,past.at(-1))
  const stage = fs.mkdtempSync('pending-')
  copy('work',stage+'/src')
  write(stage+'/record.json',r)
  fs.writeFileSync(stage+'/changes.patch',patch)
  for(let attempt=0;;attempt++) {
    try { fs.renameSync(stage,dir); break }
    catch(error) {
      if(attempt>=5 || !['EBUSY','EPERM','EACCES'].includes(error.code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50*(attempt+1))
    }
  }
  history.push(r)
  draft()
}
const cell = s => s.replaceAll('|','\\|').replace(/\r?\n/g,'<br>')
const block = s => {
  const fence = '`'.repeat(Math.max(3,...Array.from(s.matchAll(/`+/g),m=>m[0].length+1)))
  return fence+'\n'+s+'\n'+fence
}
function render(history) {
  let chat = '# 模拟开发回放\n\n问答为教学模拟，补丁和命令结果来自本次演练。\n'
  let table = '# 模拟开发回放 · 逐轮讲解\n\n|轮次|类型|用户提问|实际变更|答复摘要|讲解点|问题|测试|版本|\n|---|---|---|---|---|---|---|---|---|\n'
  const issues = new Map()
  history.forEach((r,i)=>{
    const key = id(i+1), root = 'rounds/'+key
    const result = r.result ? '退出码 '+r.result.code+(r.result.detail?' · '+r.result.detail:'') : '未运行'
    if(r.issue) issues.set(r.issue,r.phase)
    chat += '\n## '+key+'\n\n> '+r.question.replaceAll('\n','\n> ')+'\n\n<details><summary>工作过程 · '+r.type+'</summary>\n\n'+r.process+'\n\n'
    if(r.files.length) chat += '模拟代码贡献 · '+r.author+'\n\n[完整补丁]('+root+'/changes.patch)\n\n'+block(fs.readFileSync(root+'/changes.patch','utf8'))+'\n\n'
    if(r.result) chat += '运行于本轮源码临时副本 · '+result+'\n\n'+block(JSON.stringify(r.test)+'\n'+r.result.output)+'\n\n'
    chat += '</details>\n\n'+r.answer+'\n'
    table += '|'+['['+key+'](01-dialogue.md#'+key.toLowerCase()+')',r.type,r.question,r.files.length ? r.author+' · '+r.files.join('\n'):'无',r.summary,r.note,[r.issue,r.phase].filter(Boolean).join(' '),result,'[源码]('+root+'/src/)'].map(cell).join('|')+'|\n'
  })
  const delta = changes('baseline',version(history.length))
  const open = [...issues].filter(([,v])=>!['修复','未复现'].includes(v))
  const problems=cmd==='verify'?verifyHistory(history):[]
  const audit = [
    '轮数 '+history.length,
    '相对基准的文件差异 '+(delta.length?delta.join(', '):'无'),
    '问题结果 '+([...issues].map(([key,phase])=>key+' '+phase).join('，')||'无'),
    '未关闭问题 '+(open.length?open.map(x=>x.join(' ')).join(', '):'无'),
    '末轮测试 '+(history.at(-1)?.result?.code===0?'退出码 0':'未通过或未运行'),
    ...(cmd==='verify'?['版本核对 '+(problems.join('，')||'通过')]:[])
  ].join('\n\n')
  if(cmd==='save'||cmd==='fork'){
    fs.writeFileSync('01-dialogue.md',chat)
    fs.writeFileSync('02-rounds.md',table+'\n## 当前核对结果\n\n'+audit+'\n')
  }
  console.log(audit)
  const final=history.at(-1)?.result
  if(cmd==='verify' && (delta.length||open.length||problems.length||(final?final.code!==0:arg!=='--source-only')))process.exitCode=1
}
if(cmd==='init') init()
else if(cmd==='retest'){
  assert(/^R\d{2,}$/.test(arg)&&args.length,'需要轮号和明确指定的测试命令')
  const result=runTest(args,'rounds/'+arg+'/src')
  process.stdout.write(result.output)
  process.exitCode=result.code
}
else {
  const history = fs.readdirSync('rounds').map((_,i)=>read('rounds/'+id(i+1)+'/record.json'))
  if(cmd==='save') save(history)
  else if(cmd==='fork') {
    const n = Number(arg), target = path.resolve(args[0])
    assert(Number.isInteger(n)&&n>=0&&n<=history.length)
    assert(path.relative('.',target).split(path.sep)[0]==='..' || path.isAbsolute(path.relative('.',target)),'请选择外部目录')
    fs.mkdirSync(target)
    for(const p of ['baseline','empty','plan.md','next.json']) copy(p,path.join(target,p))
    fs.mkdirSync(path.join(target,'rounds'))
    for(let i=1;i<=n;i++) copy('rounds/'+id(i),path.join(target,'rounds',id(i)))
    copy(version(n),path.join(target,'work'))
    process.chdir(target)
    history.length=n
    draft(n?'':'计划')
  } else assert(['status','verify'].includes(cmd),'init SOURCE | save | status | verify | fork N DEST')
  render(history)
}


