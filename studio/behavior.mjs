import assert from 'node:assert/strict'

// 可复查的表面特征，不能由此断言用户意图或身份。
export function signal(text){
  if(/Traceback \(most recent call last\)|\b\w+(?:Error|Exception):|报错|错误信息/i.test(text))return 'diagnostic'
  if(/```|(?:^|\n)\s*(?:def |function |class |const |import |from \S+ import )/m.test(text))return 'snippet'
  return /[?？]/.test(text)?'question':'other'
}

export function aggregate({Sources}){
  const seen=new Set(),first={},transitions={}
  let prompts=0,pairs=0,multi=0
  for(const source of Sources){
    for(const item of source.ChatgptSharing??[]){
      if(!item.URL||seen.has(item.URL)||!item.Conversations?.length)continue
      seen.add(item.URL)
      let previous,count=0
      for(const {Prompt} of item.Conversations){
        if(typeof Prompt!=='string'||!Prompt.trim()){previous=null;continue}
        const tag=signal(Prompt)
        if(!count)first[tag]=(first[tag]??0)+1
        if(previous){
          const row=transitions[previous]??={}
          row[tag]=(row[tag]??0)+1
          pairs++
        }
        previous=tag
        count++
        prompts++
      }
      if(count>1)multi++
    }
  }
  assert(pairs>0,'没有相邻发言')
  return {sessions:Object.values(first).reduce((a,b)=>a+b,0),multi,prompts,pairs,first,transitions}
}

// StudyChat v1 表 2 的六个大类。用作可选提示，不当作逐轮转移概率。
const study={contextual:3300,concept:1155,writing:1431,verify:414,context:1029,editing:286}
const suggestions={
  contextual:'围绕当前任务或上一句里的具体代码追问',concept:'确认一个影响实现的概念',
  writing:'请对方写一个小片段',verify:'请对方核对现有实现',context:'补充遗漏的任务条件',
  editing:'对现有代码提出局部修改',diagnostic:'对照实际报错定位问题',
  snippet:'引用当前文件中已有的代码',question:'直接问一个具体问题',other:'说明自己的进展或限制'
}

export function suggestion(history,hasCode,profile,rng,stats){
  const last=history.at(-1)
  if(!last)return '先交代目标与已知限制，只讨论计划'
  const failed=last.check?.code>0
  if(failed)return '先处理上轮检查失败，只引用可见的诊断信息'
  const weights=profile==='student'?study:stats.transitions[signal(last.question)]??stats.first
  const available=Object.entries(weights).filter(([key])=>
    key!=='diagnostic' && (hasCode||!['snippet','verify','editing'].includes(key)))
  if(!available.length)return suggestions.question
  // 最多抽取一个方向，不在循环里拼接固定句式。
  let draw=rng.unit()*available.reduce((sum,[,weight])=>sum+weight,0)
  for(const [key,weight] of available){
    draw-=weight
    if(draw<0)return suggestions[key]
  }
}
