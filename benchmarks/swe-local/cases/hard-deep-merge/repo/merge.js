function deepMerge(base, patch) {
  return Object.assign({}, base, patch);
}

module.exports = { deepMerge };
