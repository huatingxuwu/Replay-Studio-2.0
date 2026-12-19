import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {once} from 'node:events'
import {createServer} from 'node:net'

// 本机前台任务。实例与调用方共用生命周期，不安装系统服务。
const root=process.env.REPLAY_RUNTIME||'D:/ReplayStudioRuntime'
const exe=path.join(root,'llama',process.platform==='win32'?'llama-server.exe':'llama-server')
const model=path.join(root,'Qwen3-4B-Instruct-2507-Q4_K_M.gguf')
const args=process.argv.slice(2)
if(!args.length)throw Error('用法：npm run local -- session 回放目录 examples/qwen-local.json 输出.json')
for(const file of [exe,model])if(!fs.existsSync(file))throw Error('缺少本地运行文件 '+file)
const guard=createServer()
guard.listen(18081,'127.0.0.1')
await once(guard,'listening')
await new Promise(resolve=>guard.close(resolve))
const key=randomUUID()
const server=spawn(exe,['-m',model,'-a','qwen3-4b','--host','127.0.0.1','--port','18081',
  '-c','16384','-np','1','-ngl','99','--device',process.env.REPLAY_DEVICE||'Vulkan0','--no-ui','--cache-ram','0','-lv','2'],
  {env:{...process.env,LLAMA_API_KEY:key},stdio:'inherit',windowsHide:true})
const stopped=once(server,'exit')
let task
function stop(){
  if(task && task.exitCode===null)task.kill()
  if(server.exitCode===null)server.kill()
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
try{
  const start=Date.now()
  while(true){
    if(server.exitCode!==null||Date.now()-start>90000)throw Error('推理服务启动失败，请检查显卡、运行目录和端口 18081')
    const response=await fetch('http://127.0.0.1:18081/v1/models',{
      headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(1500)
    }).catch(()=>null)
    if(response?.ok && (await response.json()).data?.some(m=>m.id==='qwen3-4b'))break
    await delay(400)
  }
  console.log('本机 Qwen3 已就绪')
  task=spawn(process.execPath,['studio/main.mjs',...args],{
    stdio:'inherit',env:{...process.env,REPLAY_LOCAL_KEY:key},windowsHide:true
  })
  const [code]=await once(task,'exit')
  process.exitCode=code??1
  console.log('总耗时 '+((Date.now()-start)/1000).toFixed(1)+' 秒')
}finally{
  stop()
  await stopped
}
