const assert = require('node:assert/strict')
const lines = require(process.cwd() + '/lines.cjs')
for (const [chunks, expected] of [
  [['a\nb\n'], ['a','b']],
  [['ER','ROR\n'], ['ERROR']],
  [['a\n\nb'], ['a','','b']],
  [['ERROR\nERROR\r\n'], ['ERROR','ERROR']],
  [[' ERROR\nERROR\r\n'], [' ERROR','ERROR']],
  [['a\r','\nb\n'], ['a','b']],
  [['\n','\n'], ['','']],
  [[], []],
  [['a\rb'], ['a\rb']]
]) {
  const actual = [...lines(chunks)]
  console.log(JSON.stringify({chunks,actual,expected}))
  assert.deepEqual(actual, expected)
}
