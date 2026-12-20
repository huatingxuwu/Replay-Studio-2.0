import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {sourceFiles,validate} from './story.mjs'
import {evaluate} from '../project-replay/scripts/evidence.mjs'

// 只执行操作者指定的本地测试。每个候选从同一份源码重新开始。
export function testRunner(driver){
  const test=path.resolve(driver)
  const initial=fs.readFileSync(test)
  return function run(snapshot){
    assert(fs.readFileSync(test).equals(initial),'测试驱动已变化')
    const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'replay-probe-'))
    try{
      for(const [file,text] of Object.entries(snapshot)){
        validate(file)
        const dest=path.join(cwd,file)
        fs.mkdirSync(path.dirname(dest),{recursive:true})
        fs.writeFileSync(dest,text)
      }
      const p=spawnSync(process.execPath,[test],{cwd,timeout:60000,windowsHide:true,encoding:'utf8'})
      if(p.error)throw p.error
      assert(p.status!==null,'测试进程异常终止')
      return {code:p.status,output:p.stdout+p.stderr,stdoutLength:p.stdout.length,
        observation:p.stdout.trim().split(/\r*\n/).at(-1).slice(0,500)}
    }finally{fs.rmSync(cwd,{recursive:true,force:true})}
  }
}
export function probe(source,driver,variants){
  return probeFiles(sourceFiles(source),testRunner(driver),variants)
}
export function probeFiles(files,run,variants){
  assert(Array.isArray(variants)&&variants.length,'缺少候选')
  assert.equal(run(files).code,0,'原版测试未通过，停止构造候选')
  const results=variants.map(({name,file,from,to,expectFailure})=>{
    validate(file)
    assert(Object.hasOwn(files,file)&&[name,from,expectFailure].every(x=>typeof x==='string'&&x.trim())
      &&typeof to==='string'&&from!==to,'无效候选')
    const text=files[file]
    assert(text.indexOf(from)>=0&&text.indexOf(from)===text.lastIndexOf(from),'修改位置必须唯一：'+name)
    const changed=text.replace(from,()=>to)
    const result=run({...files,[file]:changed})
    const evidence={name,file,code:result.code,observation:result.observation}
    if(!result.code)return {...evidence,accepted:false,reason:'测试仍通过'}
    try{
      evaluate({phase:'复现',result,expectFailure})
      if(!/^AssertionError(?:[: \[]|$)/m.test(result.output))throw Error('没有目标断言')
    }catch(error){
      return {...evidence,accepted:false,reason:error.message}
    }
    return {...evidence,accepted:true,reason:'命中目标断言',write:{[file]:changed},expectFailure}
  })
  assert.equal(run(files).code,0,'原版复测失败，结果不稳定')
  return results
}
