const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { ensureGatewayTenantContext, isTrustedGatewayRequest } = require('./trustedGateway');

const authMiddleware = async (req, res, next) => {
  try {
    if (isTrustedGatewayRequest(req)) {
      try {
        const gateway = await ensureGatewayTenantContext(req);
        if (!gateway.ok) {
          return res.status(gateway.status || 401).json({
            success: false,
            message: gateway.message || 'Trusted gateway authentication failed.',
          });
        }

        req.user = gateway.user;
        req.trustedGateway = true;
        req.platformContext = gateway.platformContext;
        return next();
      } catch (gatewayError) {
        console.error('Trusted gateway auth error:', gatewayError);
        return res.status(401).json({
          success: false,
          message: 'Trusted gateway authentication failed.',
        });
      }
    }

    // Get token from header
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ 
        success: false, 
        message: 'Access denied. No token provided.' 
      });
    }

    const token = authHeader.split(' ')[1];

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check if user exists and is active
    const userResult = await pool.query(
      'SELECT id, email, name, avatar, is_verified, is_active FROM users WHERE id = $1',
      [decoded.userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({ 
        success: false, 
        message: 'User not found.' 
      });
    }

    const user = userResult.rows[0];

    if (!user.is_active) {
      return res.status(401).json({ 
        success: false, 
        message: 'Account is deactivated.' 
      });
    }

    // Attach user to request
    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid token.' 
      });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        success: false, 
        message: 'Token expired.' 
      });
    }
    console.error('Auth middleware error:', error);
    return res.status(500).json({ 
      success: false, 
      message: 'Server error.' 
    });
  }
};

module.exports = authMiddleware;
