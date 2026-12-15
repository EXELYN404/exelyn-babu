function getUserName(user) {
  return user && user.name ? user.name : '';
}

module.exports = { getUserName };
