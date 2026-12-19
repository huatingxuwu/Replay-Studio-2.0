import {randomInt} from 'node:crypto'

// 随机的是可行的叙事选择，候选与代码状态的对应由剧本提供。
export function chooser(seed=randomInt(0x100000000)){
  let state=Number(seed)
  if(!Number.isInteger(state)||state<0||state>0xffffffff) throw Error('种子应为 0 到 4294967295 的整数')
  function unit(){
    state=(Math.imul(1664525,state)+1013904223)>>>0
    return state/0x100000000
  }
  return {
    unit,
    seed: state,
    pick(options){
      if(!options.length) throw Error('缺少可用候选')
      return options[Math.floor(unit()*options.length)]
    }
  }
}

const directions={
  '不同意见':['拿自己的输入质疑结论','坚持保留已写好的调用方式','指出方案会影响原来的行为','拒绝超出当前任务的改动','要求用一个反例说明','提出更简单的替代方案'],
  '返工':['改常量后旧用例失败','用户撤回先前的假设','用第二份数据复查第一次修复','测试通过后发现界面文案仍不对','发现测试绕开了真实操作','撤销改动并缩小排查范围'],
  '动手':['提交一个最小失败用例','先写数据构造函数让 AI 检查','只贴自己不确定的一行','自己改完请对方只做审查','把已有模块接到调用处','先实现正常路径再讨论例外'],
  '日常交流':['直接承接上一句','拿具体数值核对','暂缓一个功能','说清使用场景','追问一处变量的含义','把两个相关问题放在一起']
}

export function writingPlan(seed){
  const rng=chooser(seed)
  const lines=Object.entries(directions).map(([name,items])=>{
    const first=rng.pick(items)
    return name+'：'+first+'、'+rng.pick(items.filter(x=>x!==first))
  })
  return ['候选方向（种子 '+rng.seed+'，只供编排，勿照抄）',...lines,
    '先按当前源码、已知现象和上轮答复筛选，缺乏依据就跳过。不要照分类顺序排轮次。可用一次用户提交引发质疑和返工，不要求每轮安排冲突。',
    '用户实际贴出实现时将代码写入本轮 write，author 标用户。AI 只评审时不要代改。如果出现返工，保留前后两版和触发输入，说明哪个判断变了。'].join('\n')
}
