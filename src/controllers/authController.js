const crypto = require('crypto');
const User = require('../models/User');
const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} = require('../config/jwt');
const sendEmail = require('../utils/sendEmail');
const {
  buildResetPasswordUrl,
  isSelfRegistrationAllowed,
} = require('../services/remoteAccessService');

function isLoopbackAddress(address) {
  const normalized = String(address || '').trim().toLowerCase();
  return normalized === '127.0.0.1'
    || normalized === '::1'
    || normalized === '::ffff:127.0.0.1';
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost'
    || normalized === '127.0.0.1'
    || normalized === '::1';
}

function isLoopbackRequest(req) {
  return isLoopbackAddress(req && req.socket && req.socket.remoteAddress)
    || isLoopbackAddress(req && req.connection && req.connection.remoteAddress);
}

function isTrustedLocalOrigin(req) {
  const origin = String(req && req.headers && req.headers.origin || '').trim();
  const host = String(req && req.headers && req.headers.host || '').trim().toLowerCase();
  if (!origin || !host) return false;

  try {
    const parsed = new URL(origin);
    return isLoopbackHostname(parsed.hostname) && parsed.host.toLowerCase() === host;
  } catch (_) {
    return false;
  }
}

// @desc    Register user
// @route   POST /api/auth/register
exports.register = async (req, res) => {
  try {
    if (!isSelfRegistrationAllowed()) {
      return res.status(403).json({
        success: false,
        message: 'Self-registration is disabled. Please use an existing account.',
      });
    }

    const { name, email, password } = req.body;

    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'Email already registered',
      });
    }

    const user = await User.create({ name, email, password });

    const accessToken = generateAccessToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    await User.findByIdAndUpdate(user._id, { refreshToken });

    res.status(201).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

// @desc    Auth UI configuration
// @route   GET /api/auth/config
exports.getAuthConfig = async (req, res) => {
  res.json({
    success: true,
    data: {
      allowSelfRegistration: isSelfRegistrationAllowed(),
    },
  });
};

// @desc    Create a browser session for the local machine only
// @route   POST /api/auth/local-session
exports.createLocalSession = async (req, res) => {
  if (!isLoopbackRequest(req) || !isTrustedLocalOrigin(req)) {
    return res.status(403).json({
      success: false,
      message: 'Local session is available only from this machine and local dashboard origin',
    });
  }

  try {
    const user = await User.findOne({ isActive: true });
    if (!user) {
      return res.status(503).json({
        success: false,
        message: 'No active local account is available',
      });
    }

    return res.json({
      success: true,
      data: {
        accessToken: generateAccessToken(user._id),
        localOnly: true,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Unable to create local session',
    });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await User.findOneWithPassword({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials',
      });
    }

    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Account has been deactivated',
      });
    }

    const isMatch = await User.matchPassword(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials',
      });
    }

    const accessToken = generateAccessToken(user._id, { passwordAuthenticated: true });
    const refreshToken = generateRefreshToken(user._id, { passwordAuthenticated: true });

    await User.findByIdAndUpdate(user._id, { refreshToken });

    res.json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
exports.logout = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { refreshToken: undefined });

    res.json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

// @desc    Refresh access token
// @route   POST /api/auth/refresh-token
exports.refreshToken = async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required',
      });
    }

    const decoded = verifyRefreshToken(refreshToken);
    const user = await User.findById(decoded.id);

    if (!user || user.refreshToken !== refreshToken) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token',
      });
    }

    const session = { passwordAuthenticated: decoded.passwordAuthenticated === true };
    const newAccessToken = generateAccessToken(user._id, session);
    const newRefreshToken = generateRefreshToken(user._id, session);

    await User.findByIdAndUpdate(user._id, { refreshToken: newRefreshToken });

    res.json({
      success: true,
      data: {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      },
    });
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid refresh token',
    });
  }
};

// @desc    Forgot password
// @route   POST /api/auth/forgot-password
exports.forgotPassword = async (req, res) => {
  try {
    const user = await User.findOne({ email: req.body.email.toLowerCase() });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No user found with that email',
      });
    }

    const { resetToken, resetPasswordToken, resetPasswordExpire } =
      User.getResetPasswordToken();

    await User.findByIdAndUpdate(user._id, {
      resetPasswordToken,
      resetPasswordExpire,
    });

    const resetUrl = await buildResetPasswordUrl(resetToken);

    const html = `
      <h1>Password Reset Request</h1>
      <p>You requested a password reset for your QuantMatrix account.</p>
      <p>Click the link below to reset your password:</p>
      <a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">Reset Password</a>
      <p>This link will expire in 10 minutes.</p>
      <p>If you did not request this, please ignore this email.</p>
    `;

    try {
      await sendEmail({
        email: user.email,
        subject: 'QuantMatrix - Password Reset',
        html,
      });

      res.json({
        success: true,
        message: 'Password reset email sent',
      });
    } catch (emailError) {
      await User.findByIdAndUpdate(user._id, {
        resetPasswordToken: undefined,
        resetPasswordExpire: undefined,
      });

      return res.status(500).json({
        success: false,
        message: 'Email could not be sent',
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

// @desc    Reset password
// @route   PUT /api/auth/reset-password/:resetToken
exports.resetPassword = async (req, res) => {
  try {
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(req.params.resetToken)
      .digest('hex');

    const user = await User.findOne({ resetPasswordToken });

    if (!user || !user.resetPasswordExpire || user.resetPasswordExpire < Date.now()) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset token',
      });
    }

    await User.saveWithPasswordHash(user, req.body.password);
    await User.findByIdAndUpdate(user._id, {
      resetPasswordToken: undefined,
      resetPasswordExpire: undefined,
      refreshToken: undefined,
    });

    res.json({
      success: true,
      message: 'Password reset successful',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};
