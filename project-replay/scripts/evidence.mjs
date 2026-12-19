import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const digest=data=>createHash('sha256').update(data).digest('hex')

// 命令中的脚本以及另外声明的相对路径参与比对，不推断整个依赖树。
export function testIdentity(argv,extra=[]) {
  assert(Array.isArray(extra),'testFiles 必须是数组')
  const files=new Map()
  for(const name of extra){
    assert(typeof name==='string' && !path.isAbsolute(name) && !name.split(/[\\/]/).includes('..'),'非法测试路径')
    files.set(name,path.join('work',name))
  }
  for(const arg of argv.slice(1)){
    if(!/\.(?:[cm]?js|py|ts|rb|ps1|sh)$/i.test(arg))continue
    const file=path.resolve('work',arg)
    if(fs.statSync(file,{throwIfNoEntry:false})?.isFile())files.set(arg,file)
  }
  const inputs=[...files].sort(([a],[b])=>a.localeCompare(b)).map(([name,file])=>[name,digest(fs.readFileSync(file))])
  return {id:digest(JSON.stringify([argv,inputs])),files:inputs.map(([name])=>name)}
}

export function evaluate(r,previous){
  const {code,output}=r.result
  const lines=output.split(/\r*\n/).map(line=>line.trim()).filter(Boolean)
  const assertion=lines.findLast(line=>/^AssertionError(?:[: \[]|$)/.test(line))
  const observation=r.result.observation
  const statements=lines.filter(line=>/^assert[\s.(]/.test(line)).slice(-2)
  if(assertion && (!statements.length || /^AssertionError: .+/.test(assertion)))statements.push(assertion)
  // Go 将失败位置和用例名写到 stdout，末行通常只有 FAIL。
  const goIndex=lines.findIndex(line=>/^--- FAIL: Test\S* \([\d.]+s\)$/.test(line))
  const goPoint=goIndex>0 && /_test\.go:\d+: .+/.test(lines[goIndex-1]) ? lines[goIndex-1] : ''
  const point=goPoint || statements.join(' → ')
  const problem=lines.find(line=>/^(?:ModuleNotFoundError|ImportError|SyntaxError|ReferenceError|PermissionError|FileNotFoundError|TypeError|Error: Cannot find module|Error \[ERR_MODULE_NOT_FOUND\])/.test(line))
  r.result.detail=(code===0?'通过':problem || point || lines.at(-1) || '无诊断输出').slice(0,300)
  if(r.phase==='复现'){
    if(code===0){
      assert(previous?.phase==='引入' && r.onPass,'未复现失败，不能沿用预设故障。请提供 onPass 或调整计划')
      for(const key of ['question','answer','process','summary','note']){
        assert(typeof r.onPass[key]==='string' && r.onPass[key].trim(),'onPass 缺少 '+key)
        r[key]=r.onPass[key]
      }
      r.type='核对'
      r.phase='未复现'
    }else{
      assert(!problem,'运行错误，不能认定故障复现：'+problem)
      if(r.expectFailure){
        const diagnostic=output.slice(r.result.stdoutLength??0)
        assert(typeof r.expectFailure==='string' && r.expectFailure.trim() &&
          [diagnostic,observation,goPoint].some(s=>s?.includes(r.expectFailure)),'失败与指定用例不符：'+r.result.detail)
      }else assert(assertion,'没有识别到断言失败，请检查环境或指定 expectFailure：'+r.result.detail)
      if(previous?.phase==='复现'){
        r.result.changedFailure=r.result.detail!==previous.result.detail || observation!==previous.result.observation
      }
    }
  }
  if(r.phase==='修复')assert.equal(code,0,'仍有失败：'+r.result.detail)
  delete r.onPass
}
