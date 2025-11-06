import jwt from 'jsonwebtoken';
import { dbAuth } from '../db/databaseClient.js';

// Helper function to get JWT secret (trimmed and validated)
function getJWTSecret() {
  const secret = (process.env.JWT_SECRET || 'test-secret-key-for-tests').trim();
  if (!secret || secret === '') {
    console.error('[Auth] JWT_SECRET is empty, using default (INSECURE!)');
    return 'test-secret-key-for-tests';
  }
  return secret;
}

// Helper function to validate token format
function validateTokenFormat(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token must be a non-empty string' };
  }
  
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'Token must have 3 parts separated by dots' };
  }
  
  return { valid: true };
}

export const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      console.log('[Auth] No token provided');
      return res.status(401).json({ 
        success: false, 
        error: 'Access token required' 
      });
    }

    // Validate token format first
    const formatValidation = validateTokenFormat(token);
    if (!formatValidation.valid) {
      console.error('[Auth] Invalid token format:', formatValidation.error);
      console.error('[Auth] Token preview:', token.substring(0, 20) + '...' + token.substring(token.length - 20));
      return res.status(401).json({ 
        success: false, 
        error: 'Invalid token format' 
      });
    }

    // Get and validate JWT secret
    const secret = getJWTSecret();
    const secretLength = secret.length;
    console.log(`[Auth] Verifying token with secret (length: ${secretLength})`);

    // Verify JWT token
    let decoded;
    try {
      decoded = jwt.verify(token, secret);
      console.log('[Auth] Token decoded successfully:', { 
        userId: decoded.userId, 
        email: decoded.email,
        exp: decoded.exp,
        iat: decoded.iat
      });
    } catch (jwtError) {
      // Enhanced error logging
      const errorType = jwtError.name || 'Unknown';
      const errorMessage = jwtError.message || 'Unknown error';
      const tokenPreview = token.length > 40 
        ? `${token.substring(0, 20)}...${token.substring(token.length - 20)}`
        : token.substring(0, 40) + '...';
      
      console.error('[Auth] JWT verification failed:', {
        errorType,
        errorMessage,
        tokenPreview,
        secretLength,
        secretIsDefault: secret === 'test-secret-key-for-tests'
      });
      
      // Provide specific error messages
      let userMessage = 'Invalid or expired token';
      if (errorMessage.includes('expired')) {
        userMessage = 'Your session has expired. Please log in again.';
      } else if (errorMessage.includes('invalid signature')) {
        userMessage = 'Invalid session. Please log in again.';
      } else if (errorMessage.includes('malformed')) {
        userMessage = 'Invalid token format. Please log in again.';
      }
      
      return res.status(401).json({ 
        success: false, 
        error: userMessage,
        ...(process.env.NODE_ENV === 'development' && {
          details: errorMessage,
          errorType
        })
      });
    }
    
    // Get user from Auth to ensure they still exist
    const { data, error } = await dbAuth.admin.getUserById(decoded.userId);
    const user = data?.user || data; // Handle both Supabase response formats
    
    console.log('[Auth] User lookup result:', { 
      found: !!user, 
      error: error?.message || null,
      userId: decoded.userId 
    });
    
    if (error || !user) {
      console.error('[Auth] User not found in database:', error);
      
      // In mock mode, if user doesn't exist but token is valid, create a minimal user
      if (process.env.USE_MOCK_DB === 'true') {
        console.log('[Auth] Mock mode: Creating user from token');
        const mockUser = {
          id: decoded.userId,
          email: decoded.email || `user-${decoded.userId}@example.com`,
          user_metadata: decoded.user_metadata || {}
        };
        
        // Store in mock auth users
        const { mockClient } = await import('../db/databaseClient.js');
        mockClient.authUsers.set(decoded.userId, mockUser);
        
        req.user = { user: mockUser };
        console.log('[Auth] Mock user created and attached:', mockUser.id);
        return next();
      }
      
      return res.status(401).json({ 
        success: false, 
        error: 'Invalid or expired token' 
      });
    }

    // Attach user to request - normalize to { user } format for routes
    req.user = { user };
    console.log('[Auth] User authenticated:', user.id);
    next();
  } catch (error) {
    console.error('[Auth] Middleware error:', error);
    return res.status(401).json({ 
      success: false, 
      error: 'Invalid or expired token' 
    });
  }
};

export default authenticateToken;



