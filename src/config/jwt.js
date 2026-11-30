const jwt = require('jsonwebtoken');

const generateAccessToken = (userId, { passwordAuthenticated = false } = {}) => {
  return jwt.sign({ id: userId, ...(passwordAuthenticated ? { passwordAuthenticated: true } : {}) }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '24h',
  });
};

const generateRefreshToken = (userId, { passwordAuthenticated = false } = {}) => {
  return jwt.sign({ id: userId, ...(passwordAuthenticated ? { passwordAuthenticated: true } : {}) }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRE || '7d',
  });
};

const verifyAccessToken = (token) => {
  return jwt.verify(token, process.env.JWT_SECRET);
};

const verifyRefreshToken = (token) => {
  return jwt.verify(token, process.env.JWT_REFRESH_SECRET);
};

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
};
