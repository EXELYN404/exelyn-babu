const { getUserName } = require('./user');

function greeting(user) {
  return `Hello, ${getUserName(user)}`;
}

module.exports = { greeting };
