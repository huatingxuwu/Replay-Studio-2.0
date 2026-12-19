import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'

test('从计划到复现、修复、验收及分支重做', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const cli=fileURLToPath(new URL('../project-replay/scripts/replay.mjs',import.meta.url))
  let cwd=root+'/演练'
  fs.mkdirSync(cwd)
  fs.mkdirSync(root+'/成品')
  const put=(name,s)=>fs.writeFileSync(cwd+'/'+name,s)
  const get=name=>fs.readFileSync(cwd+'/'+name,'utf8')
  function run(code,...args){
    const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'})
    assert.equal(r.status,code,r.stderr+r.stdout)
    return r.stdout
  }
  const good='module.exports=(rows,visible,i)=>rows.filter(row=>row.id!==visible[i].id)\n'
  const bad='module.exports=(rows,visible,i)=>rows.filter((row,j)=>j!==i)\n'
  const check=[process.execPath,'-e',"const rows=[{id:1},{id:2}];require('assert').deepEqual(require('./remove.cjs')(rows,rows.slice(1),0),[rows[0]])"]
  put('../成品/remove.cjs',good)
  run(0,'init','../成品')
  const save=(type,question,answer,phase='',code=0)=>{
    put('next.json',JSON.stringify({type,question,answer,process:'检查当前删除逻辑',summary:answer,note:'行号与编号',issue:phase?'B1':'',phase,test:type==='计划'||phase==='引入'?[]:check}))
    run(code,'save')
  }
  save('计划','先列计划','先实现删除，再检查筛选。')
  put('work/remove.cjs',bad)
  save('开发','加删除','按行号删除。','引入')
  save('排查','怎么删错了？','显示行号发生了变化。','复现')
  assert.match(run(1,'verify'),/M remove.cjs/)
  put('work/remove.cjs',bad+'\n')
  save('修复','修好了吗','仍然失败','修复',1)
  put('work/remove.cjs',good)
  save('修复','按编号试试','改用编号。','修复')
  save('验收','再试一次','已复测。')
  run(0,'verify')
  assert.equal(get('rounds/R03/src/remove.cjs'),bad)
  assert.match(get('01-dialogue.md'),/AssertionError/)
  assert.match(get('02-rounds.md'),/R05/)
  run(0,'fork','3','../分支')
  cwd=root+'/分支'
  assert.equal(get('work/remove.cjs'),bad)
  assert.doesNotMatch(get('02-rounds.md'),/R05/)
  put('work/remove.cjs',good)
  save('修复','重做','已改','修复')
  run(0,'verify')
  assert.equal(get('../演练/rounds/R03/src/remove.cjs'),bad)
  put('01-dialogue.md','人工校订')
  run(0,'verify')
  assert.equal(get('01-dialogue.md'),'人工校订')
  put('work/pending.txt','未归档')
  assert.match(run(1,'verify'),/pending.txt/)
  fs.unlinkSync(cwd+'/work/pending.txt')
  const patch=get('rounds/R02/changes.patch')
  put('rounds/R02/changes.patch','')
  assert.match(run(1,'verify'),/R02.*补丁/)
  put('rounds/R02/changes.patch',patch)
  put('rounds/R02/src/remove.cjs',good)
  assert.match(run(1,'verify'),/R02/)
})


