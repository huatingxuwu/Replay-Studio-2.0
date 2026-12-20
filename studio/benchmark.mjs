import {inspect} from './session.mjs'
import assert from 'node:assert/strict'

// 仅统计补丁块中的代码行，排除文件头和二进制元数据。
export function measure(row,work){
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
  let hint=''
  if(added+removed>=150){
    hint='本轮新增 '+added+' 行，删除 '+removed+' 行。'
    if(work?.introduced)hint+='首次识别 '+work.introduced+' 个成品定义，修改 '+work.updated+' 个。可在拆分审阅中按依赖组核对。'
    else if(work?.updated)hint+='只识别到 '+work.updated+' 个已有定义发生变化，建议先核对回归用例。'
    else hint+='建议按可单独检查的行为拆分'+
      (names.length?'，可从 '+[...new Set(names.slice(0,2).concat(names.slice(-2)))].join('、')+' 入手。':'。')
  }
  return {key:row.key,added,removed,hint}
}

// 用成品里的同名定义对齐各版，不按轮号对齐。只保留名称和位置，不导出函数源码。
export function distribution(rows,route){
  const byRound=new Map(rows.map(row=>[row.key,{key:row.key,introduced:0,updated:0,groups:[]}]))
  const timeline=new Map()
  for(const {id,stage,members} of route.steps)for(const member of members){
    const {file,name,first,updates=[]}=member
    if(!first)continue
    timeline.set(JSON.stringify([file,name]),{file,name,first})
    for(const key of [first,...updates]){
      const r=byRound.get(key)
      const kind=first===key?'introduced':'updated'
      r[kind]++
      if(r.groups.at(-1)?.stage!==stage)r.groups.push({stage,items:[]})
      r.groups.at(-1).items.push({id,file,name,kind})
    }
  }
  const rounds=[...byRound.values()]
  const peak=rounds.reduce((a,b)=>!a||a.introduced<b.introduced?b:a,null)
  return {rounds,timeline,peak:peak?.introduced?{key:peak.key,count:peak.introduced}:null}
}

export function compareRounds(before,after){
  const moves=new Map()
  for(const [symbol,{file,name,first}] of before.timeline){
    const next=after.timeline.get(symbol)
    if(!next)continue
    const pair=first+' '+next.first
    if(!moves.has(pair))moves.set(pair,{from:first,to:next.first,functions:[]})
    moves.get(pair).functions.push({file,name})
  }
  const links=[...moves.values()].sort((a,b)=>Number(a.from.slice(1))-Number(b.from.slice(1))||Number(a.to.slice(1))-Number(b.to.slice(1)))
  return {matched:links.reduce((n,m)=>n+m.functions.length,0),links}
}

export function benchmark(rows,distribution){
  assert(rows.length,'暂无已归档轮次')
  const sizes=rows.map((row,i)=>measure(row,distribution?.rounds[i]))
  const changes=rows.filter(r=>r.files.length)
  return {
    rounds:rows.length,changes:changes.length,checkedChanges:changes.filter(r=>r.result).length,
    reproduced:new Set(rows.filter(r=>r.phase==='复现').map(r=>r.issue)).size,
    fixed:rows.filter(r=>r.phase==='修复').length,
    finalExit:rows.at(-1)?.result?.code??null,
    peak:sizes.reduce((a,b)=>a.added+a.removed>=b.added+b.removed?a:b),
    ...(distribution?{peakIntroduced:distribution.peak,located:distribution.timeline.size}:{}),
    split:sizes.flatMap((s,i)=>s.hint?[{...s,...distribution?.rounds[i]}]:[]),
    findings:rows.flatMap((r,i)=>inspect(r,rows.slice(0,i)).map(message=>({round:r.key,message})))
  }
}
