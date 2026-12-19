import {inspect} from './session.mjs'
import assert from 'node:assert/strict'

// 仅统计补丁块中的代码行，排除文件头和二进制元数据。
export function measure(row){
  let added=0,removed=0,hunk=false
  const names=[]
  for(const line of row.patch.split('\n')){
    if(line.startsWith('diff --git '))hunk=false
    if(line.startsWith('@@ '))hunk=true
    if(!hunk)continue
    if(line.startsWith('-'))removed++
    if(!line.startsWith('+'))continue
    added++
    const match=line.match(/^\+\s*(?:async\s+)?(?:def|function\*?|class|func)\s+(?:\([^)]*\)\s*)?([\w$]+)/)
    if(match)names.push(match[1])
  }
  const hint=added+removed>=150
    ? '本轮新增 '+added+' 行，删除 '+removed+' 行。建议按可单独检查的行为拆分'+
      (names.length?'，可从 '+[...new Set(names.slice(0,2).concat(names.slice(-2)))].join('、')+' 入手。':'。')
    : ''
  return {key:row.key,added,removed,hint}
}

export function benchmark(rows){
  assert(rows.length,'暂无已归档轮次')
  const sizes=rows.map(measure)
  const changes=rows.filter(r=>r.files.length)
  return {
    rounds:rows.length,changes:changes.length,checkedChanges:changes.filter(r=>r.result).length,
    reproduced:new Set(rows.filter(r=>r.phase==='复现').map(r=>r.issue)).size,
    fixed:rows.filter(r=>r.phase==='修复').length,
    finalExit:rows.at(-1)?.result?.code??null,
    peak:sizes.reduce((a,b)=>a.added+a.removed>=b.added+b.removed?a:b),
    split:sizes.filter(s=>s.hint),
    findings:rows.flatMap((r,i)=>inspect(r,rows.slice(0,i)).map(message=>({round:r.key,message})))
  }
}
