import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
let dir='demo-output'
for(let i=2;existsSync(dir);i++) dir='demo-output-'+i
execFileSync(process.execPath,['studio/main.mjs','build','examples/source','examples/story.json',dir,'examples/check.cjs'],{stdio:'inherit'})
