function canonicalJSON(value) {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
  })
}

export const sameJSON = (left, right) => left === right || canonicalJSON(left) === canonicalJSON(right)
