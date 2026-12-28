const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%*?-_']
const pick = (chars) => chars[crypto.getRandomValues(new Uint32Array(1))[0] % chars.length]

/** A strong random password: 16 characters with upper and lower case letters, digits and a symbol. */
export function suggestPassword(length = 16) {
  const all = sets.join('')
  const chars = [...sets.map(pick), ...Array.from({ length: length - sets.length }, () => pick(all))]
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = crypto.getRandomValues(new Uint32Array(1))[0] % (index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]]
  }
  return chars.join('')
}
