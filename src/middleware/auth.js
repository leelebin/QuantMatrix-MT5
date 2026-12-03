const { verifyAccessToken } = require('../config/jwt');
const User = require('../models/User');

const authenticateAccessToken = async (token, { includeSession = false } = {}) => {
  if (!token) {
    const error = new Error('Not authorized to access this route');
    error.statusCode = 401;
    throw error;
  }

  const decoded = verifyAccessToken(token);
  const user = await User.findById(decoded.id);

  if (!user) {
    const error = new Error('User not found');
    error.statusCode = 401;
    throw error;
  }

  if (!user.isActive) {
    const error = new Error('Account has been deactivated');
    error.statusCode = 401;
    throw error;
  }

  return includeSession ? { user, passwordAuthenticated: decoded.passwordAuthenticated === true } : user;
};

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route',
    });
  }

  try {
    const session = await authenticateAccessToken(token, { includeSession: true });
    req.user = session.user;
    req.passwordAuthenticated = session.passwordAuthenticated;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: error.message || 'Not authorized to access this route',
    });
  }
};

const authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Role '${req.user.role}' is not authorized to access this route`,
      });
    }
    next();
  };
};

function isTradingOperator(user) {
  const operatorIds = (process.env.TRADING_OPERATOR_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
  return !!user && (user.role === 'admin' || operatorIds.includes(String(user._id)));
}

function authorizeTradingOperator(req, res, next) {
  if (req.passwordAuthenticated !== true) {
    // The localhost auto session never carries the password claim. The
    // dashboard reacts to this code by asking for an email + password sign-in.
    return res.status(403).json({
      success: false,
      code: 'PASSWORD_SIGN_IN_REQUIRED',
      message: 'Password sign-in as an authorized trading operator is required',
    });
  }
  if (!isTradingOperator(req.user)) {
    const userId = req.user && req.user._id != null ? String(req.user._id) : '';
    return res.status(403).json({
      success: false,
      code: 'TRADING_OPERATOR_NOT_AUTHORIZED',
      userId,
      message: `This account is not an authorized trading operator. Add TRADING_OPERATOR_USER_IDS=${userId} to .env and restart the server.`,
    });
  }
  next();
}

module.exports = { protect, authorize, authorizeTradingOperator, isTradingOperator, authenticateAccessToken };
