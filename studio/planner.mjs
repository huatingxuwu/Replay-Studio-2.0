import path from 'node:path'
import {createRequire} from 'node:module'

const require=createRequire(import.meta.url)
const pkg='@vscode/tree-sitter-wasm'
const languages=new Map(Object.entries({py:'python',go:'go',js:'javascript',mjs:'javascript',cjs:'javascript',ts:'typescript',tsx:'tsx'}))
const functions=new Set(['function_definition','function_declaration','method_declaration','method_definition',
  'generator_function_declaration','function_expression','generator_function','arrow_function'])
const field=(node,name)=>node?.childForFieldName(name)
const unquote=node=>node.text.slice(1,-1)
const join=(scope,name)=>scope?scope+'.'+name:name
const target=(file,name)=>file+'::'+name

// 只解析显式导入。动态加载、包别名和第三方符号不在项目文件中猜测。
function imports(node,file,files,aliases){
  const dir=path.posix.dirname(file)
  if(node.type==='import_spec'){
    const prefix=files['go.mod']?.match(/^module\s+(\S+)/m)?.[1]
    const name=unquote(field(node,'path'))
    if(prefix&&name.startsWith(prefix+'/')){
      const folder=name.slice(prefix.length+1)
      aliases.set(field(node,'name')?.text||path.posix.basename(folder),{file:folder})
    }
  }else if(node.type==='import_from_statement'){
    const mod=field(node,'module_name')?.text
    if(!mod||mod.startsWith('..'))return
    const base=mod.replace(/^\./,'').replaceAll('.','/')+'.py'
    const local=path.posix.join(dir,base)
    const src=mod.startsWith('.')||!Object.hasOwn(files,base)?local:base
    if(!Object.hasOwn(files,src))return
    for(const item of node.childrenForFieldName('name')){
      const name=field(item,'name')?.text||item.text
      aliases.set(field(item,'alias')?.text||name,{file:src,name})
    }
  }else if(node.type==='import_statement'&&file.endsWith('.py')){
    for(const item of node.childrenForFieldName('name')){
      const mod=field(item,'name')?.text||item.text
      const src=[mod+'.py',path.posix.join(dir,mod+'.py')].find(f=>Object.hasOwn(files,f))
      if(src)aliases.set(field(item,'alias')?.text||mod,{file:src})
    }
  }else if(node.type==='import_statement'||node.type==='variable_declarator'){
    const value=field(node,'value')
    const requireCall=field(value,'function')?.text==='require'
    const literal=requireCall?field(value,'arguments')?.firstNamedChild:field(node,'source')
    if(literal?.type!=='string')return
    const spec=unquote(literal)
    if(!spec.startsWith('.'))return
    const base=path.posix.join(dir,spec)
    const src=['','.js','.ts','.tsx','.mjs','/index.js','/index.ts'].map(x=>base+x).find(x=>Object.hasOwn(files,x))
    if(!src)return
    if(requireCall){
      const binding=field(node,'name')
      if(binding.type==='identifier')aliases.set(binding.text,{file:src})
      if(binding.type==='object_pattern')for(const item of binding.namedChildren){
        const name=field(item,'key')?.text||item.text
        aliases.set(field(item,'value')?.text||name,{file:src,name})
      }
      return
    }
    for(const item of node.descendantsOfType('import_specifier')){
      const name=field(item,'name').text
      aliases.set(field(item,'alias')?.text||name,{file:src,name})
    }
  }
}

function scan(root,file,files,defs){
  const go=file.endsWith('.go'),unit=go?path.posix.dirname(file):file
  const aliases=new Map()
  function visit(node,scope='',owner=null,receiver=null){
    if(!owner&&(node.type.startsWith('import')||node.type==='variable_declarator'))imports(node,file,files,aliases)
    if(node.type==='class_definition'||node.type==='class_declaration'){
      scope=join(scope,field(node,'name')?.text)
      receiver={type:scope,local:file.endsWith('.py')?'self':'this'}
    }
    if(functions.has(node.type)){
      const variable=node.parent?.type==='variable_declarator'?field(node.parent,'name'):null
      const name=variable?.text||field(node,'name')?.text
      const recv=field(node,'receiver')?.firstNamedChild
      if(recv){
        scope=field(recv,'type')?.text.replace(/^\*/,'')
        receiver={type:scope,local:field(recv,'name')?.text}
      }
      if(name){
        scope=join(scope,name)
        const line=node.startPosition.row+1
        owner={unit,aliases,receiver,calls:new Set(),deps:new Set(),bindings:new Map(),body:node.text.replaceAll('\r\n','\n'),
          result:go?field(node,'result')?.text.replace(/^\*/,''):null,
          member:{file,name:scope,line,end:node.endPosition.row+1}}
        defs.push(owner)
      }
    }
    if(owner&&node.type==='short_var_declaration'){
      const left=field(node,'left'),right=field(node,'right')
      const factory=field(right?.firstNamedChild,'function')
      if(left?.namedChildCount===1&&right?.namedChildCount===1&&factory){
        owner.bindings.set(left.text,owner.bindings.has(left.text)?null:factory.text)
      }
    }
    if(owner&&(node.type==='call'||node.type==='call_expression')){
      const callee=field(node,'function')?.text
      if(callee&&/^[\p{L}\d_$]+(?:\.[\p{L}\d_$]+)?$/u.test(callee))owner.calls.add(callee)
    }
    for(const child of node.namedChildren)visit(child,scope,owner,receiver)
  }
  visit(root)
}

function connect(defs){
  const index=new Map()
  for(const d of defs){
    const key=target(d.unit,d.member.name)
    index.set(key,index.has(key)?null:d)
  }
  for(const d of defs)for(const call of d.calls){
    const [base,attr]=call.split('.'),alias=d.aliases.get(base)
    let key
    if(attr){
      if(base===d.receiver?.local)key=target(d.unit,join(d.receiver.type,attr))
      else if(alias&&!alias.name)key=target(alias.file,attr)
      else if(d.bindings.get(base)){
        const parts=d.bindings.get(base).split('.')
        const unit=parts.length===1?d.unit:d.aliases.get(parts[0])?.file
        const factory=unit&&index.get(target(unit,parts.at(-1)))
        if(factory?.result)key=target(unit,join(factory.result,attr))
      }
    }else{
      const chain=d.member.name.split('.')
      while(chain.length){
        const scope=chain.join('.')
        if(scope===d.receiver?.type){chain.pop();continue}
        const k=target(d.unit,join(scope,base))
        if(index.has(k)){key=k;break}
        chain.pop()
      }
      key??=alias?.name?target(alias.file,alias.name):target(d.unit,base)
    }
    if(!key)continue
    const dep=index.has(key)?index.get(key):index.get(key+'.__init__')
    if(dep)d.deps.add(dep)
  }
}

// Tarjan 强连通分量。调用边从使用者指向依赖，出栈次序即依赖优先。
function groups(defs){
  const stack=[],steps=[]
  // 同一层优先安排被导入的本地包，把入口留到依赖之后。
  const units=new Map()
  for(const d of defs){
    if(!units.has(d.unit))units.set(d.unit,[])
    units.get(d.unit).push(d)
  }
  const seen=new Set()
  function visitUnit(unit){
    if(seen.has(unit))return
    seen.add(unit)
    const list=units.get(unit)
    for(const d of list)for(const {file} of d.aliases.values())if(units.has(file))visitUnit(file)
    for(const d of list)if(d.index===undefined)visit(d)
  }
  let seq=0
  function visit(d){
    d.index=d.low=seq++
    stack.push(d)
    for(const dep of d.deps){
      if(dep.index===undefined){visit(dep);d.low=Math.min(d.low,dep.low)}
      else if(!dep.group)d.low=Math.min(d.low,dep.index)
    }
    if(d.low!==d.index)return
    const group=[],id=steps.length+1
    let current
    do{
      current=stack.pop()
      current.group=id
      group.push(current)
    }while(current!==d)
    const needs=new Set(group.flatMap(x=>Array.from(x.deps,y=>y.group)))
    const recursive=needs.delete(id)
    steps.push({id,needs:[...needs].sort((a,b)=>a-b),recursive,members:group.reverse().map(x=>x.member)})
  }
  for(const unit of units.keys())visitUnit(unit)
  return steps
}

let runtime
const grammars=new Map()
export function installed(){
  try{require.resolve(pkg);return true}catch{return false}
}

async function parse(files){
  if(!installed())throw Error('依赖规划需要在 Studio 目录运行 npm ci --ignore-scripts --include=optional')
  const {Parser,Language}=require(pkg)
  runtime??=Parser.init()
  await runtime
  const defs=[],skipped=[]
  const parser=new Parser()
  try{
    for(const file of Object.keys(files).sort()){
      const lang=languages.get(path.posix.extname(file).slice(1))
      if(!lang)continue
      if(!grammars.has(lang)){
        const dir=path.dirname(require.resolve(pkg))
        grammars.set(lang,Language.load(path.join(dir,'tree-sitter-'+lang+'.wasm')))
      }
      parser.setLanguage(await grammars.get(lang))
      const tree=parser.parse(files[file])
      try{
        if(tree.rootNode.hasError)skipped.push(file)
        else scan(tree.rootNode,file,files,defs)
      }finally{tree.delete()}
    }
  }finally{parser.delete()}
  return {defs,skipped}
}

export async function plan(files){
  const {defs,skipped}=await parse(files)
  connect(defs)
  const steps=groups(defs)
  // 相邻的小函数可以同轮讲解。嵌套函数已计入内层，避免重复计数。
  const covered=new Set()
  let stage=0,lines=0,previous
  for(const step of steps){
    let count=0
    for(const {file,line,end} of step.members)for(let i=line;i<=end;i++){
      const key=file+':'+i
      if(!covered.has(key)){covered.add(key);count++}
    }
    const file=step.members[0].file
    if(file!==previous||lines+count>120){stage++;lines=0}
    step.stage=stage
    lines+=count
    previous=file
  }
  return {steps,skipped}
}

// 从已归档源码定位同文件、同限定名首次出现的位置。定义出现不代表功能已完成。
export async function locate(route,rows,loadSnapshot){
  const symbols=new Map(),previous=new Map()
  for(const {members} of route.steps)for(const m of members){
    delete m.first
    delete m.updates
    const key=target(m.file,m.name)
    symbols.set(key,symbols.has(key)?null:m)
  }
  const tracked=new Set([...symbols.values()].filter(Boolean).map(m=>m.file))
  for(const row of rows){
    const files=new Set(row.files.map(s=>s.slice(2)).filter(f=>tracked.has(f)))
    if(!files.size)continue
    const snapshot=loadSnapshot(row.key)
    const {defs,skipped}=await parse(Object.fromEntries([...files].filter(f=>Object.hasOwn(snapshot,f)).map(f=>[f,snapshot[f]])))
    const current=new Map()
    for(const {member,body} of defs){
      const id=target(member.file,member.name)
      current.set(id,current.has(id)?null:body)
    }
    for(const [id,m] of symbols){
      if(!m||!files.has(m.file)||skipped.includes(m.file)||current.get(id)===null)continue
      if(!current.has(id)){previous.delete(id);continue}
      if(!m.first)m.first=row.key
      else if(previous.get(id)!==current.get(id))(m.updates??=[]).push(row.key)
      previous.set(id,current.get(id))
    }
  }
}

export function outline({steps}){
  if(!steps.length)return ''
  const lines=['成品静态调用顺序建议。先安排必要的声明与接口，再按组设计可检查的小步。同组递归函数一起讲解。分组不等于实际轮号，未解析的依赖需复核。']
  for(const step of steps){
    const names=step.members.map(m=>m.name).join('、')
    lines.push('组'+step.stage+' #'+step.id+' '+step.members[0].file+' '+names+
      (step.recursive?'（递归）':'')+(step.needs.length?' 依赖 '+step.needs.join(','):''))
    if(lines.join('\n').length>4000){lines.pop();lines.push('其余分组省略，需核对完整源码。');break}
  }
  return lines.join('\n')
}
