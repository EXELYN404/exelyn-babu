function createCounter() {
  let value = 0;
  return {
    value,
    increment() {
      value += 1;
    },
    decrement() {
      value -= 1;
    },
    reset() {
      value = 0;
    },
  };
}

module.exports = { createCounter };
