module.exports = function* lines(chunks) {
  let rest = ''
  for (const chunk of chunks) {
    const parts = (rest + chunk).split(/\r?\n/)
    rest = parts.pop()
    yield* parts
  }
  if (rest) yield rest
}
