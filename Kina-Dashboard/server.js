const express = require('express');
const cors = require('cors');
const session = require('express-session');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { parse } = require('json2csv');
const Paymongo = require('paymongo');
require('dotenv').config();

const app = express();
const PORT = process.env.ADMIN_PORT || process.env.PORT || 3000;
const HOST = process.env.SERVER_HOST || '0.0.0.0';

// Initialize Supabase client
// Configured to use 'kina' schema to match Guest system structure
// Using SERVICE_ROLE_KEY for admin operations (full database access)
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;
const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  },
  db: {
    schema: 'kina_v2'
  }
});

// Initialize PayMongo client (if API key is provided and looks valid)
let paymongo = null;
function isPaymongoConfigured() {
  const sk = process.env.PAYMONGO_SECRET_KEY || '';
  const pk = process.env.PAYMONGO_PUBLIC_KEY || '';
  // Basic validation: PayMongo test/live secret keys typically start with 'sk_'
  // and public keys with 'pk_'. We don't enforce, but warn if patterns look wrong.
  const looksValid = sk && pk;
  return Boolean(looksValid);
}

if (isPaymongoConfigured()) {
  try {
    paymongo = new Paymongo(process.env.PAYMONGO_SECRET_KEY);
    console.log('PayMongo initialized successfully');
  } catch (error) {
    console.error('PayMongo initialization error:', error);
  }
} else {
  console.log('PayMongo not fully configured. Falling back to demo payment flow.');
}

// HTTPS Enforcement (Production only)
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    // Check if request is secure (HTTPS) or forwarded from HTTPS proxy
    if (req.header('x-forwarded-proto') !== 'https') {
      return res.redirect(`https://${req.header('host')}${req.url}`);
    }
    next();
  });
}

// Middleware
// Configure CORS based on environment
const corsOptions = {
  origin: process.env.NODE_ENV === 'production' 
    ? process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : '*'
    : true, // In development, allow all origins (needed for localhost with credentials)
  credentials: true, // Required for cookies
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['Set-Cookie']
};
app.use(cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Session configuration
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  name: 'kina.sid', // Explicit session cookie name
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax' // Required for modern browsers
  }
}));

// Payment gateway readiness endpoint
app.get('/api/payments/status', (req, res) => {
  const configured = isPaymongoConfigured();
  res.json({
    gateway: 'paymongo',
    configured,
    publicKeyPresent: Boolean(process.env.PAYMONGO_PUBLIC_KEY),
    secretKeyPresent: Boolean(process.env.PAYMONGO_SECRET_KEY)
  });
});

// Configure Nodemailer for email notifications
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD
  }
});

// Email utility functions
async function sendEmail({ to, subject, text, html }) {
  try {
    const mailOptions = {
      from: `"Kina Resort" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text,
      html
    };
    
    const info = await transporter.sendMail(mailOptions);
    
    // Log email in database
    await supabase
      .from('email_logs')
      .insert({
        recipient: to,
        subject,
        status: 'sent',
        sent_at: new Date().toISOString()
      });
    
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Email error:', error);
    
    // Log failed email
    await supabase
      .from('email_logs')
      .insert({
        recipient: to,
        subject,
        status: 'failed',
        error_message: error.message,
        sent_at: new Date().toISOString()
      });
    
    return { success: false, error: error.message };
  }
}

// Payment link signing helpers
function generatePaymentToken(bookingId, email) {
  const secret = process.env.SESSION_SECRET || 'kina-default-secret';
  const payload = `${bookingId}.${email}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function buildPaymentLink(req, booking, emailOverride = null) {
  const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  // Use provided email, or try to get from booking object
  // Handle both legacy (guest_email) and new structure (users.email)
  const email = emailOverride || booking.users?.email || booking.guest_email || booking.email || '';
  
  if (!email) {
    console.error('Warning: buildPaymentLink called without email. Booking ID:', booking.id);
    // Return link without token - payment page will handle gracefully
    return `${baseUrl}/pay/${booking.id}`;
  }
  
  const token = generatePaymentToken(booking.id, email);
  return `${baseUrl}/pay/${booking.id}?t=${token}`;
}

function verifyPaymentToken(bookingId, email, token) {
  if (!token || !bookingId || !email) {
    return false;
  }
  const expected = generatePaymentToken(bookingId, email);
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const tokenBuffer = Buffer.from(token, 'utf8');
  
  // timingSafeEqual requires same length buffers
  if (expectedBuffer.length !== tokenBuffer.length) {
    return false;
  }
  
  try {
    return crypto.timingSafeEqual(expectedBuffer, tokenBuffer);
  } catch (error) {
    // Fallback to simple comparison if timingSafeEqual fails
    return expected === token;
  }
}

// Log audit trail
async function logAudit({ userId, action, details, userRole, req }) {
  try {
    // Determine table name from action
    let tableName = 'users';
    if (action.includes('booking')) {
      tableName = 'bookings';
    } else if (action.includes('user')) {
      tableName = 'users';
    }
    
    const auditData = {
        user_id: userId,
        action,
      table_name: tableName,
        created_at: new Date().toISOString()
    };
    
    // Add optional fields if available
    if (details) {
      auditData.new_values = { details, role: userRole };
    }
    
    if (req) {
      // Extract IP address and convert to INET format if needed
      const ipAddr = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
      // Remove '::ffff:' prefix if present (IPv4-mapped IPv6)
      const cleanIp = ipAddr ? ipAddr.replace(/^::ffff:/, '') : null;
      if (cleanIp) {
        auditData.ip_address = cleanIp;
      }
      auditData.user_agent = req.get('user-agent');
    }
    
    // Extract record_id from details if present (e.g., "Created booking <id>")
    const idMatch = details.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i);
    if (idMatch) {
      auditData.record_id = idMatch[0];
    }
    
    const { data, error } = await supabase
      .from('audit_logs')
      .insert(auditData)
      .select();
    
    if (error) {
      console.error('Audit logging error:', error.message, error.details || '');
    } else {
      console.log('Audit log created:', action, 'by user:', userId);
    }
  } catch (error) {
    console.error('Audit logging exception:', error.message, error);
  }
  
  // Always return, don't block the main request
  return;
}

// Authentication middleware
function requireAuth(req, res, next) {
  // Debug: Log session info in development
  if (process.env.NODE_ENV !== 'production') {
    console.log('[Auth Debug] Session ID:', req.sessionID);
    console.log('[Auth Debug] Session user:', req.session?.user ? 'exists' : 'missing');
    console.log('[Auth Debug] Cookies:', req.headers.cookie ? 'present' : 'missing');
  }
  
  // Check if session exists
  if (!req.session) {
    return res.status(401).json({ 
      error: 'Unauthorized', 
      details: 'Session not initialized. Please login.',
      path: req.path
    });
  }
  
  // Check if user is authenticated
  if (!req.session.user) {
    return res.status(401).json({ 
      error: 'Unauthorized', 
      details: 'No session found. Please login.',
      path: req.path
    });
  }
  
  next();
}

// Check role middleware
function requireRole(allowedRoles) {
  return (req, res, next) => {
    if (!req.session.user || !allowedRoles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

// ==================== AUTHENTICATION ROUTES ====================

// Register new user
app.post('/api/register', async (req, res) => {
  try {
    const { email, password, full_name, role = 'staff' } = req.body;
    
    // Validate inputs
    if (!email || !password || !full_name) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    // Check if user already exists
    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();
    
    if (existingUser) {
      return res.status(400).json({ error: 'User already exists' });
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Insert user into database
    const { data: user, error } = await supabase
      .from('users')
      .insert({
        email,
        password: hashedPassword,
        full_name,
        role: role === 'admin' ? 'admin' : 'staff',
        is_active: true,
        created_at: new Date().toISOString()
      })
      .select()
      .single();
    
    if (error) {
      return res.status(500).json({ error: 'Registration failed' });
    }
    
    // Log audit
    await logAudit({
      userId: user.id,
      action: 'user_register',
      details: `New ${role} user registered`,
      userRole: role,
      req
    });
    
    res.status(201).json({ message: 'Registration successful', userId: user.id });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Login - Admin only
app.post('/api/login', async (req, res) => {
  try {
    const { email, password, userType } = req.body;
    
    // Log login attempt (for debugging - remove sensitive data in production)
    console.log('Login attempt:', { email, userType: userType || 'admin', hasPassword: !!password });
    
    if (!email || !password) {
      console.log('Login failed: Missing required fields');
      return res.status(400).json({ error: 'Email and password required' });
    }
    
    // Only admin login allowed - userType defaults to 'admin' if not provided
    const requestedUserType = userType || 'admin';
    if (requestedUserType !== 'admin') {
      console.log('Login failed: Only admin login allowed');
      return res.status(403).json({ error: 'Only admin accounts can access this portal' });
    }
    
    // Find user - explicitly select columns (password might be restricted)
    const { data: user, error } = await supabase
      .from('users')
      .select('id, email, password, full_name, first_name, last_name, role, is_active, created_at, last_login')
      .eq('email', email)
      .single();
    
    if (error) {
      console.error('[Login Debug] Database error during login:', error);
      console.error('[Login Debug] Error details:', JSON.stringify(error, null, 2));
      
      // If it's a "not found" error (PGRST116), that's expected for invalid email
      if (error.code === 'PGRST116' || error.message?.includes('No rows')) {
        console.log('[Login Debug] User not found in database');
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      // For other database errors, return 500
      return res.status(500).json({ error: 'Database error during login', details: error.message });
    }
    
    if (!user) {
      console.log('[Login Debug] User not found (no data returned)');
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    console.log('[Login Debug] User found:', { id: user.id, email: user.email, role: user.role, is_active: user.is_active });
    
    // Check if user is active
    if (!user.is_active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }
    
    // Only admin role allowed
    if (user.role !== 'admin') {
      console.log('[Login Debug] Role mismatch: Only admin allowed, but user role is:', user.role);
      return res.status(403).json({ error: 'Only admin accounts can access this portal' });
    }
    
    // Verify password
    console.log('[Login Debug] Verifying password...');
    if (!user.password) {
      console.error('[Login Debug] User has no password hash!');
      return res.status(500).json({ error: 'User account configuration error' });
    }
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      console.log('[Login Debug] Password verification failed');
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    console.log('[Login Debug] Password verified successfully');
    
    // Create session
    req.session.user = {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role
    };
    
    // Debug: Log session creation in development
    if (process.env.NODE_ENV !== 'production') {
      console.log('[Login Debug] Session created for user:', user.email);
      console.log('[Login Debug] Session ID:', req.sessionID);
      console.log('[Login Debug] Cookie will be sent:', req.session.cookie);
    }
    
    // Explicitly save session to ensure cookie is set
    req.session.save((err) => {
      if (err) {
        console.error('Session save error:', err);
      }
    });
    
    // Log audit
    await logAudit({
      userId: user.id,
      action: 'user_login',
      details: `User logged in from ${req.ip}`,
      userRole: user.role,
      req
    });
    
    // Update last login
    await supabase
      .from('users')
      .update({ last_login: new Date().toISOString() })
      .eq('id', user.id);
    
    res.json({
      message: 'Login successful',
      user: req.session.user
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Logout
app.post('/api/logout', requireAuth, async (req, res) => {
  try {
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'user_logout',
      details: 'User logged out',
      userRole: req.session.user.role,
      req
    });
    
    req.session.destroy((err) => {
      if (err) {
        return res.status(500).json({ error: 'Logout failed' });
      }
      res.json({ message: 'Logout successful' });
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get current user
app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.session.user });
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
  try {
    // Test Supabase connection with a simple query
    const { count, error } = await supabase.from('users').select('*', { count: 'exact', head: true });
    if (error) {
      console.error('Supabase health check error:', error);
      return res.status(503).json({ 
        status: 'error', 
        database: 'disconnected',
        error: error.message 
      });
    }
    res.json({ 
      status: 'healthy', 
      database: 'connected',
      server: 'running',
      users: count || 0
    });
  } catch (error) {
    console.error('Health check error:', error);
    res.status(503).json({ 
      status: 'error', 
      database: 'error',
      error: error.message 
    });
  }
});

// ==================== BOOKINGS ROUTES ====================

// Get all bookings
app.get('/api/bookings', requireAuth, async (req, res) => {
  try {
    const { status, packageId, limit = 100, offset = 0 } = req.query;
    
    // Use joins to get packages and users, matching guest system structure
    // FK constraint exists for user_id, so automatic joins should work
    let baseQuery = supabase
      .from('bookings')
      .select('*, packages(*)')
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);
    
    if (status && status !== 'all') {
      baseQuery = baseQuery.eq('status', status);
    }
    
    if (packageId) {
      baseQuery = baseQuery.eq('package_id', packageId);
    }
    
    // Try automatic join first (now that FK constraint exists)
    // If it fails, fall back to manual fetching
    const queryWithUsers = baseQuery.select('*, packages(*), users!bookings_user_id_fkey(*), booking_items(*)');
    const { data: bookings, error } = await queryWithUsers;
    
    if (error) {
      console.error('Get bookings query error (trying automatic join):', error);
      // Fallback: fetch without users join
      const { data: bookingsWithoutUsers, error: fallbackError } = await baseQuery;
      if (fallbackError) {
        throw fallbackError;
      }
      
      // Manually fetch users in batch (optimized)
      const userIds = [...new Set((bookingsWithoutUsers || []).filter(b => b.user_id).map(b => b.user_id))];
      let usersMap = {};
      if (userIds.length > 0) {
        const { data: users } = await supabase
          .from('users')
          .select('id, email, full_name, first_name, last_name')
          .in('id', userIds);
        usersMap = (users || []).reduce((acc, user) => {
          acc[user.id] = user;
          return acc;
        }, {});
      }
      
      // Fetch booking_items for each booking
      const bookingsWithItems = await Promise.all((bookingsWithoutUsers || []).map(async (booking) => {
        const { data: items } = await supabase
          .from('booking_items')
          .select('*')
          .eq('booking_id', booking.id);
        
        return {
          ...booking,
          users: usersMap[booking.user_id] || null,
          booking_items: items || []
        };
      }));
      
      console.log(`Returning ${bookingsWithItems.length} bookings (with fallback user fetching)`);
      return res.json({ bookings: bookingsWithItems });
    }
    
    // Success with automatic join - fetch booking_items for each booking
    const bookingsWithItems = await Promise.all((bookings || []).map(async (booking) => {
      const { data: items } = await supabase
        .from('booking_items')
        .select('*')
        .eq('booking_id', booking.id);
      
      return {
        ...booking,
        booking_items: items || []
      };
    }));
    
    console.log(`Returning ${bookingsWithItems.length} bookings`);
    res.json({ bookings: bookingsWithItems });
  } catch (error) {
    console.error('Get bookings error:', error);
    res.status(500).json({ error: 'Failed to fetch bookings', details: error.message });
  }
});

// Get single booking
app.get('/api/bookings/:id', requireAuth, async (req, res) => {
  try {
    // Use automatic joins with explicit foreign key relationship
    let query = supabase
      .from('bookings')
      .select('*, packages(*), users!bookings_user_id_fkey(*), booking_items(*)')
      .eq('id', req.params.id)
      .single();
    
    const { data: booking, error } = await query;
    
    if (error) {
      console.error('Get booking query error:', error);
      // Fallback: try without users join
      const { data: bookingWithoutUser, error: fallbackError } = await supabase
        .from('bookings')
        .select('*, packages(*), booking_items(*)')
        .eq('id', req.params.id)
        .single();
      
      if (fallbackError) {
        throw fallbackError;
      }
      
      // Fetch user manually
      let userData = null;
      if (bookingWithoutUser && bookingWithoutUser.user_id) {
        const { data: user } = await supabase
          .from('users')
          .select('id, email, full_name, first_name, last_name')
          .eq('id', bookingWithoutUser.user_id)
          .single();
        userData = user;
      }
      
      return res.json({ booking: { ...bookingWithoutUser, users: userData } });
    }
    
    res.json({ booking });
  } catch (error) {
    console.error('Get booking error:', error);
    res.status(500).json({ error: 'Failed to fetch booking', details: error.message });
  }
});

// Create new booking
app.post('/api/bookings', requireAuth, async (req, res) => {
  try {
    // Support both new structure (package_id, user_id) and legacy structure (guest_name, room_type)
    const { 
      // New structure
      package_id, user_id, guests, total_cost, contact_number, special_requests,
      per_room_guests, selected_cottages, cottage_dates, hall_id,
      // Legacy structure (backward compatibility)
      guest_name, guest_email, guest_phone, room_type, booking_time,
      // Common fields
      check_in, check_out, status = 'pending', guest_count = 1, adults, kids,
      visit_time, cottage, entrance_fee, cottage_fee
    } = req.body;
    
    // Validate dates only if provided (allow creating draft/partial bookings)
    if (check_in && check_out) {
      const checkInDate = new Date(check_in);
      const checkOutDate = new Date(check_out);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (checkInDate < today) {
        return res.status(400).json({ error: 'Check-in date cannot be in the past' });
      }
      if (checkOutDate < checkInDate) {
        return res.status(400).json({ error: 'Check-out date cannot be before check-in date' });
      }
    }
    
    let userId = user_id;
    let packageId = package_id;
    
    // Validate user_id if provided - ensure it exists
    if (userId) {
      const { data: existingUser, error: userCheckError } = await supabase
        .from('users')
        .select('id')
        .eq('id', userId)
        .single();
      
      if (!existingUser || userCheckError) {
        console.warn(`Provided user_id ${userId} does not exist. Will create/find user from guest_email or make user_id optional.`);
        userId = null; // Reset to null so we can create/find user
      }
    }
    
    // Handle legacy structure: find or create user from guest_email
    if (!userId && guest_email) {
      const { data: existingUser } = await supabase
        .from('users')
        .select('id')
        .eq('email', guest_email)
        .single();
      
      if (existingUser) {
        userId = existingUser.id;
      } else {
        // Create user if doesn't exist (for legacy admin bookings)
        const { data: newUser, error: userError } = await supabase
          .from('users')
          .insert({
            email: guest_email,
            first_name: guest_name?.split(' ')[0] || 'Guest',
            last_name: guest_name?.split(' ').slice(1).join(' ') || 'User',
            full_name: guest_name || `${guest_email} User`,
            role: 'customer',
            is_active: true
          })
          .select('id')
          .single();
        
        if (userError) {
          console.error('Error creating user:', userError);
          return res.status(500).json({ error: 'Failed to create user account', details: userError.message });
        }
        userId = newUser.id;
      }
    }
    
    // Handle legacy structure: find package from room_type
    if (!packageId && room_type) {
      // Map room_type to package (simplified - may need adjustment based on your packages)
      const { data: packageData } = await supabase
        .from('packages')
        .select('id')
        .ilike('title', `%${room_type}%`)
        .or('category.eq.rooms')
        .limit(1)
        .single();
      
      if (packageData) {
        packageId = packageData.id;
      } else {
        // Don't fail - room_type is optional per user requirements
        console.warn(`Package not found for room type: ${room_type}. Continuing without package_id.`);
        packageId = null;
      }
    }
    
    // Allow user_id to be optional if guest_email is not provided (for draft bookings)
    // But warn if neither is provided
    if (!userId && !guest_email) {
      console.warn('Creating booking without user_id or guest_email - this may cause issues with email receipts');
      // Set to null instead of blocking - database constraint will handle if needed
    }
    
    // Build guests JSONB object
    let guestsObj = guests;
    if (!guestsObj) {
      guestsObj = {
        adults: adults || 0,
        children: kids || 0
      };
    }
    
    // Calculate total cost if not provided
    let finalTotalCost = total_cost;
    if (!finalTotalCost) {
      const baseCapacity = 4;
      const totalGuests = (guestsObj.adults || 0) + (guestsObj.children || 0);
      const additionalGuests = Math.max(0, totalGuests - baseCapacity);
      const extraGuestCharge = additionalGuests * 100;
      finalTotalCost = (entrance_fee || 0) + (cottage_fee || 0) + extraGuestCharge;
    }
    
    // Create booking with unified structure
    const bookingData = {
      user_id: userId || null, // Allow null if user not found/created
      package_id: packageId || null, // Allow null (room selection is optional)
      check_in: check_in,
      check_out: check_out,
      guests: guestsObj,
      status: status,
      total_cost: finalTotalCost,
      contact_number: contact_number || guest_phone || null,
      special_requests: special_requests || null,
      created_by: req.session.user.id,
      // Legacy fields (for backward compatibility with existing data)
      booking_time: booking_time || null,
      visit_time: visit_time || null,
      entrance_fee: entrance_fee || 0,
      cottage_fee: cottage_fee || 0
    };
    
    const { data: booking, error } = await supabase
      .from('bookings')
      .insert(bookingData)
      .select()
      .single();
    
    if (error) throw error;
    
    // Create booking_items based on what's provided
    const bookingItems = [];
    
    // Create booking_items for rooms
    if (per_room_guests && Array.isArray(per_room_guests) && per_room_guests.length > 0) {
      per_room_guests.forEach((room, index) => {
        bookingItems.push({
          booking_id: booking.id,
          item_type: 'room',
          item_id: room.roomId || room.item_id || `Room ${index + 1}`,
          guest_name: room.guestName || guest_name || null,
          adults: room.adults || 0,
          children: room.children || 0
        });
      });
    }
    
    // Create booking_items for cottages
    if (selected_cottages && Array.isArray(selected_cottages) && selected_cottages.length > 0) {
      const datesToUse = cottage_dates && Array.isArray(cottage_dates) ? cottage_dates : [check_in];
      selected_cottages.forEach(cottageId => {
        datesToUse.forEach(date => {
          bookingItems.push({
            booking_id: booking.id,
            item_type: 'cottage',
            item_id: cottageId,
            usage_date: date
          });
        });
      });
    } else if (cottage) {
      // Legacy cottage field
      bookingItems.push({
        booking_id: booking.id,
        item_type: 'cottage',
        item_id: cottage,
        usage_date: check_in
      });
    }
    
    // Create booking_items for function halls
    if (hall_id) {
      bookingItems.push({
        booking_id: booking.id,
        item_type: 'function-hall',
        item_id: hall_id,
        usage_date: check_in
      });
    }
    
    // Insert all booking_items
    if (bookingItems.length > 0) {
      const { error: itemsError } = await supabase
        .from('booking_items')
        .insert(bookingItems);
      
      if (itemsError) {
        console.error('Error creating booking items:', itemsError);
        // Don't fail the request, but log the error
      }
    }
    
    // Fetch user info for email and audit
    const { data: userData } = await supabase
      .from('users')
      .select('email, full_name, first_name, last_name')
      .eq('id', userId)
      .single();
    
    const userEmail = userData?.email || guest_email;
    const userName = userData?.full_name || userData?.first_name + ' ' + userData?.last_name || guest_name || 'Guest';
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'booking_create',
      details: `Created booking ${booking.id} for user ${userId}`,
      userRole: req.session.user.role,
      req
    });
    
    // Send booking receipt email
    if (userEmail) {
      const statusMessage = status === 'confirmed' 
        ? 'Your booking has been confirmed!' 
        : status === 'pending' 
        ? 'Your booking request has been received and is pending confirmation.'
        : 'Your booking has been cancelled.';
      
      // Pass email explicitly to ensure token is generated with correct email
      const payNowLink = buildPaymentLink(req, booking, userEmail);
      const emailBody = `
        <!DOCTYPE html>
        <html>
        <head>
          <style>
            body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
            .container { max-width: 600px; margin: 0 auto; padding: 20px; }
            .header { background: linear-gradient(135deg, #4e8fff 0%, #4e8fff 100%); color: white; padding: 30px; text-align: center; border-radius: 8px 8px 0 0; }
            .header h1 { margin: 0; font-size: 24px; }
            .content { background: #f9fafb; padding: 30px; border-radius: 0 0 8px 8px; }
            .details-box { background: white; padding: 20px; border-radius: 8px; margin: 20px 0; }
            .details-box h2 { margin-top: 0; color: #4e8fff; border-bottom: 2px solid #4e8fff; padding-bottom: 10px; }
            .detail-row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #eee; }
            .detail-row:last-child { border-bottom: none; }
            .detail-label { font-weight: 600; color: #666; }
            .detail-value { color: #333; text-align: right; }
            .status-badge { padding: 5px 15px; border-radius: 20px; font-size: 12px; font-weight: 600; text-transform: capitalize; display: inline-block; }
            .status-confirmed { background: #27ae60; color: white; }
            .status-pending { background: #f8f32b; color: #333; }
            .status-cancelled { background: #e74c3c; color: white; }
            .total-box { background: #4e8fff; color: white; padding: 20px; border-radius: 8px; margin-top: 20px; }
            .total-box h3 { margin: 0 0 10px 0; font-size: 18px; }
            .total-amount { font-size: 32px; font-weight: 700; margin: 0; }
            .actions { text-align: center; margin-top: 20px; }
            .btn { display: inline-block; padding: 12px 20px; background: #27ae60; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 700; }
            .btn:hover { background: #1f8a4d; }
            .footer { text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #ddd; color: #666; font-size: 14px; }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <h1>🏖️ Kina Resort</h1>
              <p style="margin: 10px 0 0 0;">Booking Receipt</p>
            </div>
            
            <div class="content">
              <p>Dear ${userName},</p>
              <p><strong>${statusMessage}</strong></p>
              
              <div class="details-box">
                <h2>Guest Information</h2>
                <div class="detail-row">
                  <span class="detail-label">Name:</span>
                  <span class="detail-value">${userName}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Email:</span>
                  <span class="detail-value">${userEmail}</span>
                </div>
                ${booking.contact_number ? `
                <div class="detail-row">
                  <span class="detail-label">Phone:</span>
                  <span class="detail-value">${booking.contact_number}</span>
                </div>
                ` : ''}
                <div class="detail-row">
                  <span class="detail-label">Booking Status:</span>
                  <span class="detail-value"><span class="status-badge status-${status}">${status}</span></span>
                </div>
              </div>
              
              <div class="details-box">
                <h2>Booking Details</h2>
                <div class="detail-row">
                  <span class="detail-label">Total Guests:</span>
                  <span class="detail-value">${(guestsObj.adults || 0) + (guestsObj.children || 0)}</span>
                </div>
                ${guestsObj.adults > 0 || guestsObj.children > 0 ? `
                <div class="detail-row">
                  <span class="detail-label">Guest Breakdown:</span>
                  <span class="detail-value">${guestsObj.adults || 0} Adult(s), ${guestsObj.children || 0} Kid(s)</span>
                </div>
                ` : ''}
                ${booking.visit_time ? `
                <div class="detail-row">
                  <span class="detail-label">Visit Time:</span>
                  <span class="detail-value">${booking.visit_time}</span>
                </div>
                ` : ''}
                <div class="detail-row">
                  <span class="detail-label">Check-in:</span>
                  <span class="detail-value">${new Date(check_in).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Check-out:</span>
                  <span class="detail-value">${new Date(check_out).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                </div>
                ${booking.booking_time ? `
                <div class="detail-row">
                  <span class="detail-label">Booking Time:</span>
                  <span class="detail-value">${booking.booking_time}</span>
                </div>
                ` : ''}
                ${booking.special_requests ? `
                <div class="detail-row">
                  <span class="detail-label">Special Requests:</span>
                  <span class="detail-value">${booking.special_requests}</span>
                </div>
                ` : ''}
              </div>
              
              ${finalTotalCost > 0 ? `
              <div class="details-box">
                <h2>Cost Breakdown</h2>
                ${booking.entrance_fee > 0 ? `
                <div class="detail-row">
                  <span class="detail-label">Entrance Fee:</span>
                  <span class="detail-value">₱${booking.entrance_fee.toFixed(2)}</span>
                </div>
                ` : ''}
                ${booking.cottage_fee > 0 ? `
                <div class="detail-row">
                  <span class="detail-label">Cottage Fee:</span>
                  <span class="detail-value">₱${booking.cottage_fee.toFixed(2)}</span>
                </div>
                ` : ''}
              </div>
              
              <div class="total-box">
                <h3>Total Amount</h3>
                <p class="total-amount">₱${finalTotalCost.toFixed(2)}</p>
              </div>
              ` : ''}
              ${(status !== 'cancelled' && finalTotalCost > 0) ? `
              <div class="actions">
                <a href="${payNowLink}" class="btn">Pay Now</a>
              </div>
              ` : ''}
              
              <div class="footer">
                <p><strong>Thank you for choosing Kina Resort!</strong></p>
                <p>If you have any questions, please contact us at your earliest convenience.</p>
                <p style="margin-top: 20px; font-size: 12px;">
                  This is an automated email. Please do not reply directly to this message.
                </p>
              </div>
            </div>
          </div>
        </body>
        </html>
      `;
      
      await sendEmail({
        to: userEmail,
        subject: status === 'confirmed' ? 'Booking Confirmation - Kina Resort' : status === 'pending' ? 'Booking Receipt - Kina Resort' : 'Booking Cancellation - Kina Resort',
        html: emailBody
      });
    }
    
    // Fetch booking with related data for response
    const { data: bookingWithDetails } = await supabase
      .from('bookings')
      .select('*, packages(*), users!bookings_user_id_fkey(*), booking_items(*)')
      .eq('id', booking.id)
      .single();
    
    res.status(201).json({ booking: bookingWithDetails || booking });
  } catch (error) {
    console.error('Create booking error:', error);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

// Update booking
app.put('/api/bookings/:id', requireAuth, async (req, res) => {
  try {
    // Support both new structure and legacy structure
    const { 
      // New structure
      package_id, user_id, guests, total_cost, contact_number, special_requests,
      per_room_guests, selected_cottages, cottage_dates, hall_id,
      // Legacy structure (backward compatibility)
      guest_name, guest_email, guest_phone, room_type,
      // Common fields
      check_in, check_out, status, guest_count, adults, kids,
      visit_time, cottage, booking_time, entrance_fee, cottage_fee
    } = req.body;
    
    // Get current booking
    const { data: currentBooking } = await supabase
      .from('bookings')
      .select('*')
      .eq('id', req.params.id)
      .single();
    
    if (!currentBooking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    
    // Build update data
    const updateData = {
      updated_at: new Date().toISOString()
    };
    
    // Update basic fields
    if (check_in !== undefined) updateData.check_in = check_in;
    if (check_out !== undefined) updateData.check_out = check_out;
    if (status !== undefined) updateData.status = status;
    if (total_cost !== undefined) updateData.total_cost = total_cost;
    if (contact_number !== undefined) updateData.contact_number = contact_number;
    if (special_requests !== undefined) updateData.special_requests = special_requests;
    if (package_id !== undefined) updateData.package_id = package_id;
    if (user_id !== undefined) updateData.user_id = user_id;
    
    // Update guests JSONB
    if (guests !== undefined) {
      updateData.guests = guests;
    } else if (adults !== undefined || kids !== undefined) {
      updateData.guests = {
        adults: adults || 0,
        children: kids || 0
      };
    }
    
    // Legacy fields (for backward compatibility)
    if (booking_time !== undefined) updateData.booking_time = booking_time;
    if (visit_time !== undefined) updateData.visit_time = visit_time;
    if (entrance_fee !== undefined) updateData.entrance_fee = entrance_fee;
    if (cottage_fee !== undefined) updateData.cottage_fee = cottage_fee;
    
    // Validate dates if being updated
    if (check_in || check_out) {
      const finalCheckIn = check_in || currentBooking.check_in;
      const finalCheckOut = check_out || currentBooking.check_out;
      
      const checkInDate = new Date(finalCheckIn);
      const checkOutDate = new Date(finalCheckOut);
      
      if (checkOutDate < checkInDate) {
        return res.status(400).json({ error: 'Check-out date cannot be before check-in date' });
      }
    }
    
    // Update booking
    const { data: booking, error } = await supabase
      .from('bookings')
      .update(updateData)
      .eq('id', req.params.id)
      .select()
      .single();
    
    if (error) throw error;
    
    // Handle booking_items updates if provided
    if (per_room_guests !== undefined || selected_cottages !== undefined || hall_id !== undefined) {
      // Delete existing booking_items
      await supabase
        .from('booking_items')
        .delete()
        .eq('booking_id', req.params.id);
      
      // Create new booking_items
      const bookingItems = [];
      
      if (per_room_guests && Array.isArray(per_room_guests) && per_room_guests.length > 0) {
        per_room_guests.forEach((room, index) => {
          bookingItems.push({
            booking_id: booking.id,
            item_type: 'room',
            item_id: room.roomId || room.item_id || `Room ${index + 1}`,
            guest_name: room.guestName || null,
            adults: room.adults || 0,
            children: room.children || 0
          });
        });
      }
      
      if (selected_cottages && Array.isArray(selected_cottages) && selected_cottages.length > 0) {
        const datesToUse = cottage_dates && Array.isArray(cottage_dates) ? cottage_dates : [check_in || currentBooking.check_in];
        selected_cottages.forEach(cottageId => {
          datesToUse.forEach(date => {
            bookingItems.push({
              booking_id: booking.id,
              item_type: 'cottage',
              item_id: cottageId,
              usage_date: date
            });
          });
        });
      } else if (cottage) {
        // Legacy cottage field
        bookingItems.push({
          booking_id: booking.id,
          item_type: 'cottage',
          item_id: cottage,
          usage_date: check_in || currentBooking.check_in
        });
      }
      
      if (hall_id) {
        bookingItems.push({
          booking_id: booking.id,
          item_type: 'function-hall',
          item_id: hall_id,
          usage_date: check_in || currentBooking.check_in
        });
      }
      
      if (bookingItems.length > 0) {
        const { error: itemsError } = await supabase
          .from('booking_items')
          .insert(bookingItems);
        
        if (itemsError) {
          console.error('Error updating booking items:', itemsError);
        }
      }
    }
    
    await logAudit({
      userId: req.session.user.id,
      action: 'booking_update',
      details: `Updated booking ${req.params.id}`,
      userRole: req.session.user.role,
      req
    });
    
    // Fetch updated booking with related data
    const { data: bookingWithDetails } = await supabase
      .from('bookings')
      .select('*, packages(*), users!bookings_user_id_fkey(*), booking_items(*)')
      .eq('id', req.params.id)
      .single();
    
    res.json({ booking: bookingWithDetails || booking });
  } catch (error) {
    console.error('Update booking error:', error);
    res.status(500).json({ error: 'Failed to update booking' });
  }
});

// Delete booking
app.delete('/api/bookings/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { error } = await supabase
      .from('bookings')
      .delete()
      .eq('id', req.params.id);
    
    if (error) throw error;
    
    await logAudit({
      userId: req.session.user.id,
      action: 'booking_delete',
      details: `Deleted booking ${req.params.id}`,
      userRole: req.session.user.role,
      req
    });
    
    res.json({ message: 'Booking deleted' });
  } catch (error) {
    console.error('Delete booking error:', error);
    res.status(500).json({ error: 'Failed to delete booking' });
  }
});

// ==================== DASHBOARD STATS ====================

// Get dashboard stats for Admin
app.get('/api/dashboard/stats', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    // Get total bookings
    const { data: bookings, error } = await supabase
      .from('bookings')
      .select('*');
    
    if (error) throw error;
    
    const totalBookings = bookings.length;
    const pendingBookings = bookings.filter(b => b.status === 'pending').length;
    const confirmedBookings = bookings.filter(b => b.status === 'confirmed').length;
    const cancelledBookings = bookings.filter(b => b.status === 'cancelled').length;
    
    // Calculate occupancy rate (simplified)
    const occupancyRate = totalBookings > 0 ? Math.round((confirmedBookings / totalBookings) * 100) : 0;
    
    // Calculate daily revenue (mock data - replace with actual revenue calculation)
    const dailyRevenue = confirmedBookings * 150; // Assuming $150 per room
    
    res.json({
      totalBookings,
      occupancyRate,
      dailyRevenue,
      pendingBookings,
      confirmedBookings,
      cancelledBookings
    });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard stats' });
  }
});

// Get staff dashboard data
app.get('/api/dashboard/staff', requireAuth, async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    
    // Get today's check-ins
    const { data: checkIns } = await supabase
      .from('bookings')
      .select('*')
      .eq('check_in', today)
      .in('status', ['confirmed', 'pending']);
    
    // Get today's check-outs
    const { data: checkOuts } = await supabase
      .from('bookings')
      .select('*')
      .eq('check_out', today)
      .in('status', ['confirmed', 'pending']);
    
    // Get assigned bookings for staff (if staff role assigns bookings)
    const { data: assignedBookings } = await supabase
      .from('bookings')
      .select('*')
      .in('status', ['pending'])
      .limit(20);
    
    res.json({
      checkIns: checkIns || [],
      checkOuts: checkOuts || [],
      assignedBookings: assignedBookings || []
    });
  } catch (error) {
    console.error('Staff dashboard error:', error);
    res.status(500).json({ error: 'Failed to fetch staff dashboard data' });
  }
});

// Get all users/staff
app.get('/api/users', requireAuth, async (req, res) => {
  try {
    const { data: users, error } = await supabase
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    
    res.json({ users: users || [] });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Create user (Admin only)
app.post('/api/users/create', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { email, password, full_name, role } = req.body;
    
    if (!email || !password || !full_name || !role) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    // Check if user already exists
    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();
    
    if (existingUser) {
      return res.status(400).json({ error: 'User with this email already exists' });
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Insert user
    const { data: user, error } = await supabase
      .from('users')
      .insert({
        email,
        password: hashedPassword,
        full_name,
        role,
        is_active: true,
        created_at: new Date().toISOString()
      })
      .select()
      .single();
    
    if (error) {
      console.error('Create user error:', error);
      return res.status(500).json({ error: 'Failed to create account' });
    }
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'user_create',
      details: `Created ${role} account for ${email}`,
      userRole: req.session.user.role,
      req
    });
    
    res.status(201).json({ message: 'Account created successfully', user });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update user
app.put('/api/users/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { data: user, error } = await supabase
      .from('users')
      .update(req.body)
      .eq('id', req.params.id)
      .select()
      .single();
    
    if (error) throw error;
    
    await logAudit({
      userId: req.session.user.id,
      action: 'user_update',
      details: `Updated user ${req.params.id}`,
      userRole: req.session.user.role,
      req
    });
    
    res.json({ user });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// Delete user (Admin only)
app.delete('/api/users/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    // Check if this is the last admin
    const { data: admins } = await supabase
      .from('users')
      .select('*')
      .eq('role', 'admin')
      .eq('is_active', true);
    
    // Get user to delete
    const { data: userToDelete } = await supabase
      .from('users')
      .select('*')
      .eq('id', req.params.id)
      .single();
    
    if (!userToDelete) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Prevent deleting last admin
    if (userToDelete.role === 'admin' && admins.length === 1) {
      return res.status(400).json({ error: 'Cannot delete the last admin account' });
    }
    
    // Prevent deleting yourself
    if (userToDelete.id === req.session.user.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    
    // Delete user
    const { error } = await supabase
      .from('users')
      .delete()
      .eq('id', req.params.id);
    
    if (error) throw error;
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'user_delete',
      details: `Deleted user account: ${userToDelete.email}`,
      userRole: req.session.user.role,
      req
    });
    
    res.json({ message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// ==================== ROOMS ROUTES ====================

// Create new room
app.post('/api/rooms', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { room_number, room_type_id, room_type, floor, status = 'available', price, description, maintenance_notes } = req.body;
    
    if (!room_number) {
      return res.status(400).json({ error: 'Room number is required' });
    }
    
    // Check if room number already exists
    const { data: existingRoom } = await supabase
      .from('rooms')
      .select('id')
      .eq('room_number', room_number)
      .single();
    
    if (existingRoom) {
      return res.status(400).json({ error: 'Room number already exists' });
    }
    
    // Check if using room_types table
    const { error: roomTypesError } = await supabase
      .from('room_types')
      .select('id')
      .limit(1);
    
    const useLegacySchema = !!roomTypesError;
    
    const roomData = {
      room_number,
      floor: floor || null,
      status: status || 'available',
      maintenance_notes: maintenance_notes || null,
      last_cleaned: new Date().toISOString()
    };
    
    if (useLegacySchema) {
      // Legacy: use room_type as string
      if (!room_type) {
        return res.status(400).json({ error: 'Room type is required' });
      }
      roomData.room_type = room_type;
      roomData.price = price || null;
      roomData.description = description || null;
    } else {
      // New schema: use room_type_id
      if (!room_type_id) {
        return res.status(400).json({ error: 'Room type ID is required' });
      }
      // Verify room_type exists
      const { data: roomType } = await supabase
        .from('room_types')
        .select('id')
        .eq('id', room_type_id)
        .single();
      
      if (!roomType) {
        return res.status(400).json({ error: 'Invalid room type' });
      }
      roomData.room_type_id = room_type_id;
    }
    
    const { data: room, error } = await supabase
      .from('rooms')
      .insert(roomData)
      .select()
      .single();
    
    if (error) throw error;
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'room_create',
      details: `Created room ${room_number}`,
      userRole: req.session.user.role,
      req
    });
    
    res.status(201).json({ room });
  } catch (error) {
    console.error('Create room error:', error);
    res.status(500).json({ error: 'Failed to create room' });
  }
});

// Update room
app.put('/api/rooms/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { room_number, room_type_id, room_type, floor, status, price, description, maintenance_notes, last_cleaned } = req.body;
    
    // Check if using room_types table
    const { error: roomTypesError } = await supabase
      .from('room_types')
      .select('id')
      .limit(1);
    
    const useLegacySchema = !!roomTypesError;
    
    const updateData = {
      floor: floor !== undefined ? floor : undefined,
      status: status || undefined,
      maintenance_notes: maintenance_notes !== undefined ? maintenance_notes : undefined,
      last_cleaned: last_cleaned || undefined,
      updated_at: new Date().toISOString()
    };
    
    // Check if room_number is being changed
    if (room_number) {
      const { data: existingRoom } = await supabase
        .from('rooms')
        .select('id')
        .eq('room_number', room_number)
        .neq('id', req.params.id)
        .single();
      
      if (existingRoom) {
        return res.status(400).json({ error: 'Room number already exists' });
      }
      updateData.room_number = room_number;
    }
    
    if (useLegacySchema) {
      if (room_type !== undefined) updateData.room_type = room_type;
      if (price !== undefined) updateData.price = price;
      if (description !== undefined) updateData.description = description;
    } else {
      if (room_type_id !== undefined) {
        // Verify room_type exists
        const { data: roomType } = await supabase
          .from('room_types')
          .select('id')
          .eq('id', room_type_id)
          .single();
        
        if (!roomType) {
          return res.status(400).json({ error: 'Invalid room type' });
        }
        updateData.room_type_id = room_type_id;
      }
    }
    
    // Remove undefined values
    Object.keys(updateData).forEach(key => {
      if (updateData[key] === undefined) delete updateData[key];
    });
    
    const { data: room, error } = await supabase
      .from('rooms')
      .update(updateData)
      .eq('id', req.params.id)
      .select()
      .single();
    
    if (error) throw error;
    
    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'room_update',
      details: `Updated room ${room.room_number}`,
      userRole: req.session.user.role,
      req
    });
    
    res.json({ room });
  } catch (error) {
    console.error('Update room error:', error);
    res.status(500).json({ error: 'Failed to update room' });
  }
});

// Delete room
app.delete('/api/rooms/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    // Check if room has active bookings
    const { data: bookings } = await supabase
      .from('bookings')
      .select('id')
      .eq('room_type', req.params.id) // This might need adjustment based on schema
      .in('status', ['confirmed', 'pending'])
      .limit(1);
    
    // Get room details for audit
    const { data: room } = await supabase
      .from('rooms')
      .select('room_number')
      .eq('id', req.params.id)
      .single();
    
    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }
    
    // Soft delete: set status to inactive or maintenance
    // Or hard delete if no bookings
    const { error } = await supabase
      .from('rooms')
      .delete()
      .eq('id', req.params.id);
    
    if (error) throw error;
    
    // Log audit
    await logAudit({
      userId: req.session.user.id,
      action: 'room_delete',
      details: `Deleted room ${room.room_number}`,
      userRole: req.session.user.role,
      req
    });
    
    res.json({ message: 'Room deleted successfully' });
  } catch (error) {
    console.error('Delete room error:', error);
    res.status(500).json({ error: 'Failed to delete room' });
  }
});

// Get packages (rooms, cottages, facilities) from database
app.get('/api/packages', requireAuth, async (req, res) => {
  try {
    const { category } = req.query;
    
    // Try kina_v2.packages first (if schema is set), then fallback to public.packages
    let query = supabase
      .from('packages')
      .select('*')
      .order('created_at', { ascending: true });
    
    if (category) {
      query = query.eq('category', category);
    }
    
    let { data: packages, error } = await query;
    
    // If error and it's a schema issue, try public schema
    if (error && (error.message?.includes('relation') || error.message?.includes('schema'))) {
      console.log('Trying public.packages as fallback...');
      // Try with public schema by creating a new client without schema restriction
      const publicSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      });
      
      let publicQuery = publicSupabase
        .from('packages')
        .select('*')
        .order('created_at', { ascending: true });
      
      if (category) {
        publicQuery = publicQuery.eq('category', category);
      }
      
      const { data: publicPackages, error: publicError } = await publicQuery;
      
      if (!publicError && publicPackages) {
        console.log(`Found ${publicPackages.length} packages in public schema`);
        return res.json({ packages: publicPackages || [] });
      }
    }
    
    // If no error from initial query, return packages
    if (!error && packages) {
      console.log(`Found ${packages.length} packages in kina_v2 schema`);
      return res.json({ packages: packages || [] });
    }
    
    // If schema error was handled by fallback, we already returned
    // If we get here with an error that's not a schema error, throw it
    if (error && !error.message?.includes('relation') && !error.message?.includes('schema')) {
      throw error;
    }
    
    // If we get here, no packages found in either schema (but no error)
    console.log('No packages found in either schema');
    res.json({ packages: [] });
  } catch (error) {
    console.error('Get packages error:', error);
    console.error('Error details:', {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });
    res.status(500).json({ error: 'Failed to fetch packages', details: error.message });
  }
});

// Update package image
app.put('/api/packages/:id', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { id } = req.params;
    const { image_url, title, price, capacity, description } = req.body;
    
    const updateData = {};
    if (image_url !== undefined) updateData.image_url = image_url;
    if (title !== undefined) updateData.title = title;
    if (price !== undefined) updateData.price = price;
    if (capacity !== undefined) updateData.capacity = capacity;
    if (description !== undefined) updateData.description = description;
    updateData.updated_at = new Date().toISOString();
    
    const { data: package, error } = await supabase
      .from('packages')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();
    
    if (error) {
      throw error;
    }
    
    if (!package) {
      return res.status(404).json({ error: 'Package not found' });
    }
    
    // Log audit
    await logAudit(req.session.userId, req.session.userRole, 'package_update', `Updated package ${package.title || id}`);
    
    res.json({ package });
  } catch (error) {
    console.error('Update package error:', error);
    res.status(500).json({ error: 'Failed to update package', details: error.message });
  }
});

// Bulk update package images (helper endpoint)
app.post('/api/packages/update-images', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const updates = req.body.updates || [];
    
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ error: 'Updates array is required' });
    }
    
    const results = [];
    
    for (const update of updates) {
      const { title, image_url } = update;
      
      if (!title || !image_url) {
        results.push({ title, error: 'Title and image_url are required' });
        continue;
      }
      
      // Find package by title
      const { data: packages, error: findError } = await supabase
        .from('packages')
        .select('id, title')
        .eq('title', title)
        .limit(1);
      
      if (findError) {
        results.push({ title, error: findError.message });
        continue;
      }
      
      if (!packages || packages.length === 0) {
        results.push({ title, error: 'Package not found' });
        continue;
      }
      
      const packageId = packages[0].id;
      
      // Update the package
      const { data: updatedPackage, error: updateError } = await supabase
        .from('packages')
        .update({ 
          image_url,
          updated_at: new Date().toISOString()
        })
        .eq('id', packageId)
        .select()
        .single();
      
      if (updateError) {
        results.push({ title, error: updateError.message });
        continue;
      }
      
      results.push({ title, success: true, package: updatedPackage });
    }
    
    // Log audit
    await logAudit(req.session.userId, req.session.userRole, 'package_bulk_update', `Bulk updated ${results.filter(r => r.success).length} package images`);
    
    res.json({ results, updated: results.filter(r => r.success).length });
  } catch (error) {
    console.error('Bulk update package images error:', error);
    res.status(500).json({ error: 'Failed to update package images', details: error.message });
  }
});

// Get all rooms with availability (based on bookings)
app.get('/api/rooms', requireAuth, async (req, res) => {
  try {
    const { check_in, check_out } = req.query;
    
    // Get all rooms from database
    const { data: rooms, error: roomsError } = await supabase
      .from('rooms')
      .select('*');
    
    if (roomsError) {
      console.error('Rooms fetch error:', roomsError);
      // If schema error, try public schema
      if (roomsError.message?.includes('relation') || roomsError.message?.includes('schema')) {
        console.log('Trying public.rooms as fallback...');
        const publicSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY, {
          auth: {
            autoRefreshToken: false,
            persistSession: false
          }
        });
        
        const { data: publicRooms, error: publicRoomsError } = await publicSupabase
          .from('rooms')
          .select('*');
        
        if (!publicRoomsError && publicRooms) {
          console.log(`Found ${publicRooms?.length || 0} rooms in public schema`);
          // Process public schema rooms (simplified - return as-is)
          return res.json({ rooms: (publicRooms || []).map(room => ({
            id: room.id,
            room_number: room.room_number,
            room_type_id: room.room_type_id,
            room_type: room.room_type || 'unknown',
            room_type_name: room.room_type || 'unknown',
            floor: room.floor,
            status: room.status,
            maintenance_notes: room.maintenance_notes,
            last_cleaned: room.last_cleaned,
            price: room.price || 0,
            base_price: room.price || 0,
            description: room.description,
            max_occupancy: null,
            amenities: null,
            images: null,
            is_available: room.status === 'available',
            created_at: room.created_at,
            updated_at: room.updated_at
          })) });
        }
      }
      throw roomsError;
    }
    
    if (!rooms) {
      return res.json({ rooms: [] });
    }
    
    // Get all room types (this table might not exist yet)
    const { data: allRoomTypes, error: roomTypesError } = await supabase
      .from('room_types')
      .select('*')
      .eq('is_active', true);
    
    // Check if room_types exists, if not use legacy schema
    const useLegacySchema = !!roomTypesError;
    
    // Handle legacy vs new schema
    let roomsToProcess;
    if (useLegacySchema) {
      // Legacy: rooms table has room_type as string, no room_types table
      roomsToProcess = (rooms || []).map(room => ({
        ...room,
        room_types: null,
        room_type_name: room.room_type || 'unknown'
      }));
    } else {
      // New: rooms has room_type_id that references room_types table
      const roomTypesMap = {};
      (allRoomTypes || []).forEach(rt => {
        roomTypesMap[rt.id] = rt;
      });
      
      roomsToProcess = (rooms || []).map(room => ({
        ...room,
        room_types: room.room_type_id ? roomTypesMap[room.room_type_id] : null
      }));
    }
    
    // Get bookings that overlap with the date range (if provided)
    let occupiedRooms = new Set();
    let occupiedByName = {};
    
    try {
      const { data: bookings, error: bookingsError } = await supabase
        .from('bookings')
        .select('room_type')
        .in('status', ['confirmed', 'pending']);
      
      if (bookingsError) {
        console.warn('Warning: Could not fetch bookings for availability check:', bookingsError.message);
        // Continue without booking data - rooms will all show as available
      } else if (bookings && bookings.length > 0) {
        // Filter by date range if provided
        let filteredBookings = bookings;
        if (check_in && check_out) {
          filteredBookings = bookings.filter(booking => {
            // Simple overlap check - bookings that overlap with the requested dates
            return booking.check_in && booking.check_out;
          });
        }
        
        // Count occupied rooms by name
        filteredBookings.forEach(booking => {
          const roomTypeName = (booking.room_type || '').toLowerCase();
          occupiedByName[roomTypeName] = (occupiedByName[roomTypeName] || 0) + 1;
        });
      }
    } catch (bookingsQueryError) {
      console.warn('Warning: Error querying bookings:', bookingsQueryError.message);
      // Continue without booking data
    }
    
    // Mark rooms as occupied
    roomsToProcess.forEach((room) => {
      const typeName = (room.room_type_name || room.room_type || 'unknown').toLowerCase();
      const sameTypeRooms = roomsToProcess.filter(r => {
        const rTypeName = (r.room_type_name || r.room_type || 'unknown').toLowerCase();
        return rTypeName === typeName;
      });
      const roomIndex = sameTypeRooms.findIndex(r => r.id === room.id);
      
      if (occupiedByName[typeName] && roomIndex < occupiedByName[typeName]) {
        occupiedRooms.add(room.id);
      }
    });
    
    // Add availability status and flatten data
    const roomsWithAvailability = roomsToProcess.map(room => ({
      id: room.id,
      room_number: room.room_number,
      room_type_id: room.room_type_id,
      room_type: room.room_types ? room.room_types.name : (room.room_type_name || room.room_type || 'unknown'),
      room_type_name: room.room_types ? room.room_types.name : (room.room_type_name || room.room_type || 'unknown'),
      floor: room.floor,
      status: room.status,
      maintenance_notes: room.maintenance_notes,
      last_cleaned: room.last_cleaned,
      price: room.room_types ? room.room_types.base_price : (room.price || 0),
      base_price: room.room_types ? room.room_types.base_price : (room.price || 0),
      description: room.room_types ? room.room_types.description : room.description,
      max_occupancy: room.room_types ? room.room_types.max_occupancy : null,
      amenities: room.room_types ? room.room_types.amenities : null,
      images: room.room_types ? room.room_types.images : null,
      is_available: !occupiedRooms.has(room.id) && (room.status === 'available' || room.is_active),
      created_at: room.created_at,
      updated_at: room.updated_at
    }));
    
    res.json({ rooms: roomsWithAvailability });
  } catch (error) {
    console.error('Get rooms error:', error);
    console.error('Error details:', {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
      stack: error.stack
    });
    res.status(500).json({ 
      error: 'Failed to fetch rooms', 
      details: error.message,
      code: error.code 
    });
  }
});

// Get room availability count by type (for booking form)
app.get('/api/rooms/availability', requireAuth, async (req, res) => {
  try {
    const { check_in, check_out } = req.query;
    
    if (!check_in || !check_out) {
      return res.status(400).json({ error: 'check_in and check_out dates are required' });
    }
    
    // Get all rooms
    const { data: rooms } = await supabase
      .from('rooms')
      .select('*');
    
    // Check if room_types exists
    const { data: roomTypes, error: roomTypesError } = await supabase
      .from('room_types')
      .select('id, name')
      .eq('is_active', true);
    
    const useLegacySchema = !!roomTypesError;
    
    // Count total rooms by name
    const totalByName = {};
    (rooms || []).forEach(room => {
      let typeName;
      if (useLegacySchema) {
        typeName = (room.room_type || '').toLowerCase();
      } else if (room.room_type_id && roomTypes) {
        const rt = roomTypes.find(r => r.id === room.room_type_id);
        typeName = rt ? rt.name.toLowerCase() : '';
      }
      if (typeName) {
        totalByName[typeName] = (totalByName[typeName] || 0) + 1;
      }
    });
    
    // Get conflicting bookings
    const { data: bookings } = await supabase
      .from('bookings')
      .select('room_type')
      .in('status', ['confirmed', 'pending'])
      .lt('check_in', check_out)
      .gte('check_out', check_in);
    
    // Count occupied by name
    const occupiedByName = {};
    (bookings || []).forEach(booking => {
      const typeName = (booking.room_type || '').toLowerCase();
      if (typeName) {
        occupiedByName[typeName] = (occupiedByName[typeName] || 0) + 1;
      }
    });
    
    // Calculate available by name
    const availability = {};
    Object.keys(totalByName).forEach(typeName => {
      const total = totalByName[typeName] || 0;
      const occupied = occupiedByName[typeName] || 0;
      availability[typeName] = {
        total,
        occupied,
        available: Math.max(0, total - occupied)
      };
    });
    
    // Also include room types that might not have rooms
    if (!useLegacySchema && roomTypes) {
      (roomTypes || []).forEach(rt => {
        if (rt.name) {
          const typeName = rt.name.toLowerCase();
          if (!availability[typeName]) {
            availability[typeName] = {
              total: 0,
              occupied: occupiedByName[typeName] || 0,
              available: 0
            };
          }
        }
      });
    }
    
    res.json({ availability });
  } catch (error) {
    console.error('Get room availability error:', error);
    res.status(500).json({ error: 'Failed to fetch room availability' });
  }
});

// ==================== EXPORT ROUTES ====================

// Export audit logs as CSV (Admin only)
app.get('/api/audit-logs/export', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { data: logs, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    
    // Flatten nested objects for CSV
    const flattenedLogs = (logs || []).map(log => ({
      id: log.id,
      user_id: log.user_id,
      user_role: log.user_role,
      action: log.action,
      details: log.details,
      table_name: log.table_name,
      ip_address: log.ip_address,
      created_at: log.created_at
    }));
    
    const csv = parse(flattenedLogs, {
      fields: ['id', 'user_id', 'user_role', 'action', 'details', 'table_name', 'ip_address', 'created_at']
    });
    
    res.header('Content-Type', 'text/csv');
    res.attachment('audit-logs.csv');
    res.send(csv);
  } catch (error) {
    console.error('Export audit logs error:', error);
    res.status(500).json({ error: 'Failed to export audit logs' });
  }
});

// Export bookings as CSV (Admin only)
app.get('/api/bookings/export', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { data: bookings, error } = await supabase
      .from('bookings')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    
    const csv = parse(bookings || [], {
      fields: ['id', 'guest_name', 'guest_email', 'guest_phone', 'room_type', 'check_in', 'check_out', 'status', 'guest_count', 'adults', 'kids', 'visit_time', 'cottage', 'entrance_fee', 'cottage_fee', 'extra_guest_charge', 'created_at']
    });
    
    res.header('Content-Type', 'text/csv');
    res.attachment('bookings.csv');
    res.send(csv);
  } catch (error) {
    console.error('Export bookings error:', error);
    res.status(500).json({ error: 'Failed to export bookings' });
  }
});

// ==================== AUDIT LOGS ROUTES ====================

// Get audit logs (Admin only)
app.get('/api/audit-logs', requireAuth, requireRole(['admin']), async (req, res) => {
  try {
    const { data: logs, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    
    if (error) {
      console.error('Audit logs query error:', error);
      throw error;
    }
    
    console.log('Fetched audit logs count:', logs?.length || 0);
    
    // Get unique user IDs
    const userIds = [...new Set((logs || []).map(log => log.user_id).filter(Boolean))];
    
    // Fetch all users at once for better performance
    // Try both 'users' and 'user_profiles' tables
    let usersMap = {};
    if (userIds.length > 0) {
      // First try 'users' table
      const { data: users, error: usersError } = await supabase
        .from('users')
        .select('id, full_name, email')
        .in('id', userIds);
      
      if (!usersError && users) {
        usersMap = users.reduce((acc, user) => {
          acc[user.id] = user;
          return acc;
        }, {});
      }
      
      // If no users found, try 'user_profiles'
      if (Object.keys(usersMap).length === 0) {
        const { data: userProfiles, error: profilesError } = await supabase
          .from('user_profiles')
          .select('id, full_name, email')
          .in('id', userIds);
        
        if (!profilesError && userProfiles) {
          usersMap = userProfiles.reduce((acc, user) => {
            acc[user.id] = user;
            return acc;
          }, {});
        }
      }
    }
    
    // Map logs with user details
    const logsWithUsers = (logs || []).map(log => {
      if (log.user_id && usersMap[log.user_id]) {
        return {
          ...log,
          user: usersMap[log.user_id]
        };
      }
      return {
        ...log,
        user: { id: null, full_name: 'System', email: 'N/A' }
      };
    });
    
    res.json({ logs: logsWithUsers });
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

// ==================== FORGOT PASSWORD ROUTES ====================

// Generate and send OTP
app.post('/api/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }
    
    // Check if user exists
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();
    
    if (userError || !user) {
      return res.status(400).json({ error: 'No account found with this email' });
    }
    
    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    
    // Set expiration time (15 minutes)
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 15);
    
    // Save OTP to database
    const { error: insertError } = await supabase
      .from('password_reset_otps')
      .insert({
        email,
        otp,
        expires_at: expiresAt.toISOString(),
        used: false
      });
    
    if (insertError) {
      console.error('OTP insert error:', insertError);
      return res.status(500).json({ error: 'Failed to send OTP' });
    }
    
    // Send OTP via email
    await sendEmail({
      to: email,
      subject: 'Password Reset OTP - Kina Resort',
      html: `
        <h2>Password Reset Request</h2>
        <p>Dear ${user.full_name},</p>
        <p>You requested to reset your password. Please use the OTP below:</p>
        <div style="background: #667eea; color: white; padding: 20px; text-align: center; font-size: 32px; letter-spacing: 5px; margin: 20px 0;">
          ${otp}
        </div>
        <p>This code will expire in 15 minutes.</p>
        <p>If you didn't request this, please ignore this email.</p>
        <p>Thank you,<br>Kina Resort Team</p>
      `
    });
    
    res.json({ message: 'OTP sent to your email' });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Verify OTP
app.post('/api/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;
    
    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and OTP are required' });
    }
    
    // Check OTP from database
    const { data: otpRecord, error } = await supabase
      .from('password_reset_otps')
      .select('*')
      .eq('email', email)
      .eq('otp', otp)
      .eq('used', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    
    if (error || !otpRecord) {
      return res.status(400).json({ error: 'Invalid OTP' });
    }
    
    // Check if OTP has expired
    const now = new Date();
    const expiresAt = new Date(otpRecord.expires_at);
    
    if (now > expiresAt) {
      return res.status(400).json({ error: 'OTP has expired' });
    }
    
    // Mark OTP as used
    await supabase
      .from('password_reset_otps')
      .update({ used: true })
      .eq('id', otpRecord.id);
    
    res.json({ message: 'OTP verified successfully' });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Reset password
app.post('/api/reset-password', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    
    // Check if there's a valid (recently used) OTP for this email
    const { data: recentOtp } = await supabase
      .from('password_reset_otps')
      .select('*')
      .eq('email', email)
      .eq('used', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    
    if (!recentOtp || (new Date() - new Date(recentOtp.created_at)) > 5 * 60 * 1000) {
      return res.status(400).json({ error: 'Please verify OTP first' });
    }
    
    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Update user password
    const { error: updateError } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('email', email);
    
    if (updateError) {
      return res.status(500).json({ error: 'Failed to reset password' });
    }
    
    res.json({ message: 'Password reset successful' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Payment page with PayMongo integration (guest-facing)
app.get('/pay/:id', async (req, res) => {
  try {
    const bookingId = req.params.id;
    const token = req.query.t;
    
    // Verify booking and token
    // Try to get booking with user email (using proper join)
    let { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('*, users!bookings_user_id_fkey(email)')
      .eq('id', bookingId)
      .single();
    
    // If join fails, try without join (fallback)
    if (bookingError || !booking) {
      const { data: bookingFallback, error: fallbackError } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', bookingId)
        .single();
      
      if (bookingFallback) {
        booking = bookingFallback;
      } else if (fallbackError) {
        console.error('Error fetching booking:', fallbackError);
        return res.status(400).send('<h2>Booking not found.</h2>');
      }
    }
    
    if (!booking) {
      return res.status(400).send('<h2>Booking not found.</h2>');
    }
    
    // Get email from multiple sources
    let email = '';
    
    // Try users relationship (new structure)
    if (booking.users && typeof booking.users === 'object' && booking.users.email) {
      email = booking.users.email;
    } else if (Array.isArray(booking.users) && booking.users.length > 0 && booking.users[0]?.email) {
      email = booking.users[0].email;
    }
    
    // Fallback to legacy fields
    if (!email) {
      email = booking.guest_email || booking.email || '';
    }
    
    // If still no email, try to fetch from users table directly using user_id
    if (!email && booking.user_id) {
      const { data: userData } = await supabase
        .from('users')
        .select('email')
        .eq('id', booking.user_id)
        .single();
      
      if (userData?.email) {
        email = userData.email;
      }
    }
    
    // Debug logging
    if (!email) {
      console.error('Payment link verification failed: No email found for booking', bookingId);
      console.error('Booking data:', { user_id: booking.user_id, guest_email: booking.guest_email });
    }
    
    if (!email) {
      console.error('Payment link error: No email found for booking', bookingId);
      return res.status(400).send(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Payment Error</title>
          <style>
            body { font-family: Arial, sans-serif; background: #f5f7fb; padding: 40px; text-align: center; }
            .error-box { max-width: 500px; margin: 0 auto; background: white; padding: 30px; border-radius: 10px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
            h2 { color: #e74c3c; margin-top: 0; }
            p { color: #666; line-height: 1.6; }
          </style>
        </head>
        <body>
          <div class="error-box">
            <h2>❌ Invalid Payment Link</h2>
            <p>No email address is associated with this booking. Please contact support.</p>
            <p style="font-size: 12px; color: #999; margin-top: 20px;">Booking ID: ${bookingId}</p>
          </div>
        </body>
        </html>
      `);
    }
    
    if (!token) {
      // Generate a valid payment link and redirect to it
      console.warn('Payment link accessed without token. Regenerating valid link for booking', bookingId);
      const validToken = generatePaymentToken(bookingId, email);
      const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
      const validLink = `${baseUrl}/pay/${bookingId}?t=${validToken}`;
      
      // Redirect to the valid link with token
      return res.redirect(validLink);
    }
    
    if (!verifyPaymentToken(bookingId, email, token)) {
      console.error('Token verification failed:', {
        bookingId,
        email,
        tokenLength: token?.length,
        tokenPreview: token?.substring(0, 10) + '...'
      });
      
      // Try to generate a new valid link
      const validToken = generatePaymentToken(bookingId, email);
      const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
      const validLink = `${baseUrl}/pay/${bookingId}?t=${validToken}`;
      
      return res.status(400).send(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Payment Link Invalid</title>
          <style>
            body { font-family: Arial, sans-serif; background: #f5f7fb; padding: 40px; text-align: center; }
            .error-box { max-width: 500px; margin: 0 auto; background: white; padding: 30px; border-radius: 10px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
            h2 { color: #e74c3c; margin-top: 0; }
            p { color: #666; line-height: 1.6; }
            .btn { display: inline-block; margin-top: 20px; padding: 12px 24px; background: #4e8fff; color: white; text-decoration: none; border-radius: 6px; font-weight: 600; }
            .btn:hover { background: #3a7ae8; }
          </style>
        </head>
        <body>
          <div class="error-box">
            <h2>⚠️ Invalid or Expired Payment Link</h2>
            <p>The payment link you're using is invalid or has expired. Click the button below to generate a new valid payment link.</p>
            <a href="${validLink}" class="btn">Continue to Payment</a>
            <p style="font-size: 12px; color: #999; margin-top: 20px;">If this problem persists, please contact support.</p>
          </div>
        </body>
        </html>
      `);
    }

    const totalCost = ((booking.entrance_fee || 0) + (booking.cottage_fee || 0) + (booking.extra_guest_charge || 0));
    
    // Check if PayMongo is configured
    if (!paymongo || !process.env.PAYMONGO_PUBLIC_KEY) {
      // Fallback to demo mode if PayMongo not configured
      const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
      const amount = totalCost.toFixed(2);
      return res.send(`
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Pay for Booking</title>
    <style>
      body { font-family: Arial, sans-serif; background: #f5f7fb; padding: 20px; color: #333; }
      .card { max-width: 520px; margin: 0 auto; background: #fff; border-radius: 10px; box-shadow: 0 10px 25px rgba(0,0,0,0.08); padding: 24px; }
      h1 { margin: 0 0 8px 0; font-size: 22px; }
      .muted { color: #666; margin-top: 0; }
      .amount { background: #4e8fff; color: #fff; padding: 12px 16px; border-radius: 8px; font-weight: 700; display: inline-block; margin: 12px 0 18px; }
      .methods { display: grid; gap: 10px; margin: 12px 0 18px; }
      .option { border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px; display: flex; align-items: center; gap: 10px; cursor: pointer; }
      .option input { margin-right: 8px; }
      .submit { display: inline-block; padding: 12px 18px; background: #27ae60; color: #fff; border-radius: 8px; font-weight: 700; border: none; cursor: pointer; }
      .submit:hover { background: #1f8a4d; }
      .small { color: #777; font-size: 12px; margin-top: 10px; }
      .warning { background: #fff3cd; border: 1px solid #ffc107; padding: 12px; border-radius: 8px; margin: 12px 0; color: #856404; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Kina Resort Payment</h1>
      <p class="muted">Booking for ${booking.guest_name} • ${new Date(booking.check_in).toLocaleDateString()} - ${new Date(booking.check_out).toLocaleDateString()}</p>
      <div class="amount">Amount Due: ₱${amount}</div>
      <div class="warning">⚠️ PayMongo not configured. Using demo mode.</div>
      <form method="POST" action="${baseUrl}/api/payments/confirm">
        <input type="hidden" name="booking_id" value="${bookingId}" />
        <input type="hidden" name="token" value="${token}" />
        <div class="methods">
          <label class="option"><input type="radio" name="method" value="bank" required /> Bank Payment</label>
          <label class="option"><input type="radio" name="method" value="gcash" /> GCash Payment</label>
          <label class="option"><input type="radio" name="method" value="cashier" /> Pay at Counter/Cashier</label>
        </div>
        <button type="submit" class="submit">Confirm Payment</button>
        <div class="small">Note: Configure PayMongo API keys in .env to enable real payments.</div>
      </form>
    </div>
  </body>
  </html>
      `);
    }
    
    // Convert PHP to centavos (PayMongo uses smallest currency unit)
    const amountInCents = Math.round(totalCost * 100);
    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    
    try {
      // Create payment intent with PayMongo
      // PayMongo API expects data.attributes format
      const paymentIntent = await paymongo.paymentIntents.create({
        data: {
          attributes: {
            amount: amountInCents,
            currency: 'PHP',
            payment_method_allowed: ['gcash', 'grab_pay', 'card'],
            metadata: {
              booking_id: bookingId,
              guest_email: email,
              guest_name: booking.guest_name || booking.users?.full_name || 'Guest'
            }
          }
        }
      });

      // Store payment intent ID in booking (only if payment_status column exists)
      // PayMongo response is wrapped in data property
      const intentId = paymentIntent.data?.id || paymentIntent.id;
      try {
        await supabase
          .from('bookings')
          .update({ 
            payment_status: 'pending',
            payment_transaction_id: intentId,
            payment_gateway: 'paymongo'
          })
          .eq('id', bookingId);
      } catch (dbError) {
        // Ignore if columns don't exist yet (migration not run)
        console.log('Payment fields may not exist yet. Run migration-add-payment-fields.sql');
      }

      // Render payment page with PayMongo checkout
      res.send(`
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Pay for Booking - Kina Resort</title>
    <script src="https://js.paymongo.com/v1"></script>
    <style>
      body { font-family: Arial, sans-serif; background: #f5f7fb; padding: 20px; color: #333; }
      .card { max-width: 520px; margin: 0 auto; background: #fff; border-radius: 10px; box-shadow: 0 10px 25px rgba(0,0,0,0.08); padding: 24px; }
      h1 { margin: 0 0 8px 0; font-size: 22px; }
      .muted { color: #666; margin-top: 0; }
      .amount { background: #4e8fff; color: #fff; padding: 12px 16px; border-radius: 8px; font-weight: 700; display: inline-block; margin: 12px 0 18px; }
      .payment-container { margin: 20px 0; }
      .paymongo-element { padding: 12px; border: 1px solid #e5e7eb; border-radius: 8px; margin: 10px 0; }
      .submit { display: inline-block; padding: 12px 18px; background: #27ae60; color: #fff; border-radius: 8px; font-weight: 700; border: none; cursor: pointer; width: 100%; margin-top: 10px; }
      .submit:hover { background: #1f8a4d; }
      .submit:disabled { background: #ccc; cursor: not-allowed; }
      .error { color: #e74c3c; margin-top: 10px; }
      .success { color: #27ae60; margin-top: 10px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>🏖️ Kina Resort Payment</h1>
      <p class="muted">Booking for ${booking.guest_name} • ${new Date(booking.check_in).toLocaleDateString()} - ${new Date(booking.check_out).toLocaleDateString()}</p>
      <div class="amount">Amount Due: ₱${totalCost.toFixed(2)}</div>
      
      <form id="payment-form">
        <input type="hidden" name="booking_id" value="${bookingId}" />
        <input type="hidden" name="token" value="${token}" />
        <input type="hidden" name="payment_intent_id" value="${paymentIntent.data?.id || paymentIntent.id}" />
        
        <div class="payment-container">
          <div id="paymongo-elements"></div>
          <div id="error-message" class="error"></div>
        </div>
        
        <button type="submit" class="submit" id="submit-btn">Pay ₱${totalCost.toFixed(2)}</button>
      </form>
    </div>

    <script>
      // Initialize PayMongo Elements
      const paymongoClient = Paymongo('${process.env.PAYMONGO_PUBLIC_KEY}');
      const elements = paymongoClient.elements();
      
      // Create payment method input
      const paymentMethodElement = elements.create('paymentMethod', {
        layout: 'tabs',
        paymentMethods: ['gcash', 'grab_pay', 'card']
      });
      
      paymentMethodElement.mount('#paymongo-elements');
      
      const form = document.getElementById('payment-form');
      const submitBtn = document.getElementById('submit-btn');
      const errorDiv = document.getElementById('error-message');
      
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        submitBtn.disabled = true;
        submitBtn.textContent = 'Processing...';
        errorDiv.textContent = '';
        
        try {
          // Create payment method (client SDK may return wrapped response)
          const paymentMethod = await paymongoClient.paymentMethods.create({
            type: paymentMethodElement.value,
          });
          
          // Get payment method ID (handle both wrapped and unwrapped responses)
          const paymentMethodId = paymentMethod.data?.id || paymentMethod.id;
          
          // Attach payment method to payment intent
          const response = await fetch('${baseUrl}/api/payments/paymongo/confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              booking_id: '${bookingId}',
              token: '${token}',
              payment_intent_id: '${paymentIntent.data?.id || paymentIntent.id}',
              payment_method_id: paymentMethodId
            })
          });
          
          const result = await response.json();
          
          if (result.success) {
            window.location.href = result.redirect_url || '${baseUrl}/payment-success?booking_id=${bookingId}';
          } else {
            errorDiv.textContent = result.error || 'Payment failed. Please try again.';
            submitBtn.disabled = false;
            submitBtn.textContent = 'Pay ₱${totalCost.toFixed(2)}';
          }
        } catch (error) {
          console.error('Payment error:', error);
          errorDiv.textContent = error.message || 'Payment failed. Please try again.';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Pay ₱${totalCost.toFixed(2)}';
        }
      });
    </script>
  </body>
</html>
      `);
    } catch (error) {
      console.error('PayMongo payment intent creation error:', error);
      res.status(500).send('<h2>Unable to initialize payment. Please try again later.</h2><p>Error: ' + error.message + '</p>');
    }
  } catch (e) {
    console.error('Render payment page error:', e);
    res.status(500).send('<h2>Unable to load payment page.</h2>');
  }
});

// Confirm PayMongo payment
app.post('/api/payments/paymongo/confirm', async (req, res) => {
  try {
    const { booking_id, token, payment_intent_id, payment_method_id } = req.body;
    
    if (!paymongo) {
      return res.status(500).json({ error: 'PayMongo not configured' });
    }
    
    // Verify booking
    const { data: booking } = await supabase
      .from('bookings')
      .select('*, users(email)')
      .eq('id', booking_id)
      .single();
    
    if (!booking) {
      return res.status(400).json({ error: 'Booking not found' });
    }
    
    // Get email from both legacy and new structure
    const email = booking.users?.email || booking.guest_email || booking.email || '';
    if (!email || !verifyPaymentToken(booking_id, email, token)) {
      return res.status(400).json({ error: 'Invalid or expired payment link' });
    }
    
    // Attach payment method to payment intent
    // PayMongo API expects data.attributes format
    const paymentIntent = await paymongo.paymentIntents.attach(payment_intent_id, {
      data: {
        attributes: {
          payment_method: payment_method_id
        }
      }
    });
    
    // Check payment status (PayMongo response wrapped in data)
    const intentData = paymentIntent.data || paymentIntent;
    if (intentData.attributes?.status === 'succeeded' || intentData.status === 'succeeded' || paymentIntent.status === 'succeeded') {
      // Payment successful!
      const totalCost = (booking.entrance_fee || 0) + (booking.cottage_fee || 0) + (booking.extra_guest_charge || 0);
      
      // Update booking
      const paymentMethodType = intentData.attributes?.payment_method?.type || intentData.payment_method?.type || paymentIntent.payment_method?.type || 'online';
      try {
        await supabase
          .from('bookings')
          .update({
            payment_status: 'paid',
            payment_method: paymentMethodType,
            payment_date: new Date().toISOString(),
            payment_amount: totalCost,
            status: 'confirmed',
            updated_at: new Date().toISOString()
          })
          .eq('id', booking_id);
      } catch (dbError) {
        // Fallback if payment fields don't exist
        await supabase
          .from('bookings')
          .update({
            status: 'confirmed',
            updated_at: new Date().toISOString()
          })
          .eq('id', booking_id);
      }
      
          // Create payment record (if payments table exists)
          try {
            await supabase
              .from('payments')
              .insert({
                booking_id,
                amount: totalCost,
                currency: 'PHP',
                payment_method: paymentMethodType,
                payment_gateway: 'paymongo',
                transaction_id: intentData.id || paymentIntent.id,
                gateway_response: paymentIntent,
                status: 'completed'
              });
      } catch (dbError) {
        // Ignore if payments table doesn't exist
        console.log('Payments table may not exist yet. Run migration-add-payment-fields.sql');
      }
      
      // Send receipt email
      await sendEmail({
        to: email,
        subject: 'Payment Confirmation - Kina Resort',
        html: generatePaymentReceiptHTML(booking, totalCost, paymentMethodType)
      });
      
      // Log audit trail
      await logAudit({
        userId: null,
        action: 'booking_payment',
        details: `Payment confirmed for booking ${booking.id} via PayMongo (${paymentMethodType})`,
        userRole: 'guest',
        req
      });
      
      return res.json({
        success: true,
        redirect_url: `/payment-success?booking_id=${booking_id}`
      });
    } else {
      return res.status(400).json({ error: 'Payment not completed. Status: ' + paymentIntent.status });
    }
  } catch (error) {
    console.error('PayMongo confirm error:', error);
    res.status(500).json({ error: 'Payment processing failed: ' + (error.message || 'Unknown error') });
  }
});

// Fallback payment confirmation (for demo mode when PayMongo not configured)
app.post('/api/payments/confirm', async (req, res) => {
  try {
    const { booking_id, token, method } = req.body;
    if (!booking_id || !token || !method) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    const { data: booking } = await supabase
      .from('bookings')
      .select('*, users(email)')
      .eq('id', booking_id)
      .single();
    if (!booking) {
      return res.status(400).json({ error: 'Booking not found' });
    }
    
    // Get email from both legacy and new structure
    const email = booking.users?.email || booking.guest_email || booking.email || '';
    if (!email || !verifyPaymentToken(booking_id, email, token)) {
      return res.status(400).json({ error: 'Invalid or expired payment link' });
    }

    // Optionally mark as confirmed
    if (booking.status !== 'cancelled' && booking.status !== 'confirmed') {
      await supabase
        .from('bookings')
        .update({ status: 'confirmed', updated_at: new Date().toISOString() })
        .eq('id', booking_id);
    }

    const totalCost = (booking.entrance_fee || 0) + (booking.cottage_fee || 0) + (booking.extra_guest_charge || 0);

    // Send receipt email
    await sendEmail({
      to: email,
      subject: 'Payment Confirmation - Kina Resort',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="background:#27ae60;color:#fff;padding:16px;border-radius:8px 8px 0 0;margin:0;">Payment Confirmed</h2>
          <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p>Dear ${booking.guest_name},</p>
            <p>Your payment has been recorded successfully.</p>
            <p><strong>Payment Method:</strong> ${method.toUpperCase()}</p>
            <p><strong>Booking ID:</strong> ${booking.id}</p>
            <p><strong>Amount Paid:</strong> ₱${totalCost.toFixed(2)}</p>
            <hr style="border:none;border-top:1px solid #eee;margin:16px 0;" />
            <p>Check-in: ${new Date(booking.check_in).toLocaleDateString()}</p>
            <p>Check-out: ${new Date(booking.check_out).toLocaleDateString()}</p>
            ${booking.booking_time ? `<p>Booking Time: ${booking.booking_time}</p>` : ''}
            ${booking.visit_time ? `<p>Visit Time: ${booking.visit_time}</p>` : ''}
            <p style="margin-top:20px;">Thank you for choosing Kina Resort!</p>
          </div>
        </div>
      `
    });

    // Log audit trail
    await logAudit({
      userId: null,
      action: 'booking_payment',
      details: `Payment confirmed for booking ${booking.id} via ${method} (demo mode)`,
      userRole: 'guest',
      req
    });

    // Redirect back to a simple thank-you page
    res.send(`
      <h2>Thank you! Your payment has been recorded.</h2>
      <p>A confirmation receipt was sent to ${email}.</p>
      <p><small>Note: This is demo mode. Configure PayMongo for real payments.</small></p>
    `);
  } catch (error) {
    console.error('Confirm payment error:', error);
    res.status(500).json({ error: 'Failed to confirm payment' });
  }
});

// PayMongo webhook handler (for async payment confirmations)
app.post('/api/webhooks/paymongo', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    if (!paymongo) {
      return res.status(500).json({ error: 'PayMongo not configured' });
    }
    
    const signature = req.headers['paymongo-signature'];
    const webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
    
    if (!webhookSecret) {
      console.warn('PayMongo webhook secret not configured');
      // Continue without verification in development
    } else {
      // Verify webhook signature
      const isValid = paymongo.webhooks.verify(req.body, signature, webhookSecret);
      
      if (!isValid) {
        return res.status(400).send('Invalid signature');
      }
    }
    
    const event = JSON.parse(req.body);
    const eventType = event.type;
    
    console.log('PayMongo webhook received:', eventType);
    
    // Extract payment data and booking ID from different event types
    let paymentData = null;
    let bookingId = null;
    
    // Handle different PayMongo event types
    if (eventType === 'payment.paid' || eventType === 'link.payment.paid') {
      // payment.paid or link.payment.paid events
      paymentData = event.data;
      bookingId = paymentData.attributes?.metadata?.booking_id || paymentData.metadata?.booking_id;
    } else if (eventType === 'payment_intent.succeeded') {
      // Legacy payment intent succeeded
      paymentData = event.data;
      bookingId = paymentData.metadata?.booking_id || paymentData.attributes?.metadata?.booking_id;
    } else if (eventType === 'payment.failed') {
      // Payment failed event
      paymentData = event.data;
      bookingId = paymentData.attributes?.metadata?.booking_id || paymentData.metadata?.booking_id;
    } else if (eventType === 'payment.refunded' || eventType === 'payment.refund.updated') {
      // Refund events
      paymentData = event.data;
      bookingId = paymentData.attributes?.metadata?.booking_id || paymentData.metadata?.booking_id;
    }
    
    if (!bookingId) {
      console.log('No booking_id found in webhook event metadata');
      return res.json({ received: true, message: 'No booking_id in event metadata' });
    }
    
    // Get booking
    const { data: booking } = await supabase
      .from('bookings')
      .select('*, users(email)')
      .eq('id', bookingId)
      .single();
    
    if (!booking) {
      console.error('Booking not found for webhook:', bookingId);
      return res.json({ received: true, message: 'Booking not found' });
    }
    
    const email = booking.users?.email || booking.guest_email || booking.email || '';
    const totalCost = (booking.entrance_fee || 0) + (booking.cottage_fee || 0) + (booking.extra_guest_charge || 0);
    
    // Handle different event types
    if (eventType === 'payment.paid' || eventType === 'link.payment.paid' || eventType === 'payment_intent.succeeded') {
      // Payment successful
      try {
        await supabase
          .from('bookings')
          .update({
            payment_status: 'paid',
            payment_date: new Date().toISOString(),
            status: 'confirmed',
            updated_at: new Date().toISOString()
          })
          .eq('id', bookingId);
      } catch (dbError) {
        // Fallback if payment fields don't exist
        await supabase
          .from('bookings')
          .update({
            status: 'confirmed',
            updated_at: new Date().toISOString()
          })
          .eq('id', bookingId);
      }
      
      // Create or update payment record
      const paymentAmount = paymentData.attributes?.amount 
        ? paymentData.attributes.amount / 100  // Convert from centavos to PHP
        : paymentData.amount 
        ? paymentData.amount / 100 
        : totalCost;
      
      const transactionId = paymentData.id || paymentData.attributes?.id;
      
      try {
        // Check if payment record exists
        const { data: existingPayment } = await supabase
          .from('payments')
          .select('id')
          .eq('transaction_id', transactionId)
          .single();
        
        if (existingPayment) {
          // Update existing payment
          await supabase
            .from('payments')
            .update({
              status: 'completed',
              gateway_response: paymentData,
              updated_at: new Date().toISOString()
            })
            .eq('id', existingPayment.id);
        } else {
          // Create new payment record
          await supabase
            .from('payments')
            .insert({
              booking_id: bookingId,
              amount: paymentAmount,
              currency: 'PHP',
              payment_gateway: 'paymongo',
              transaction_id: transactionId,
              gateway_response: paymentData,
              status: 'completed'
            });
        }
      } catch (dbError) {
        console.log('Payments table may not exist yet:', dbError.message);
      }
      
      // Send confirmation email
      if (email) {
        await sendEmail({
          to: email,
          subject: 'Payment Confirmation - Kina Resort',
          html: generatePaymentReceiptHTML(booking, paymentAmount, 'Online Payment')
        });
      }
      
      console.log('Payment confirmed for booking:', bookingId);
      
    } else if (eventType === 'payment.failed') {
      // Payment failed
      try {
        await supabase
          .from('bookings')
          .update({
            payment_status: 'failed',
            updated_at: new Date().toISOString()
          })
          .eq('id', bookingId);
        
        // Update or create payment record with failed status
        const transactionId = paymentData.id || paymentData.attributes?.id;
        const paymentAmount = paymentData.attributes?.amount 
          ? paymentData.attributes.amount / 100 
          : paymentData.amount 
          ? paymentData.amount / 100 
          : totalCost;
        
        try {
          const { data: existingPayment } = await supabase
            .from('payments')
            .select('id')
            .eq('transaction_id', transactionId)
            .single();
          
          if (existingPayment) {
            await supabase
              .from('payments')
              .update({
                status: 'failed',
                gateway_response: paymentData,
                updated_at: new Date().toISOString()
              })
              .eq('id', existingPayment.id);
          } else {
            await supabase
              .from('payments')
              .insert({
                booking_id: bookingId,
                amount: paymentAmount,
                currency: 'PHP',
                payment_gateway: 'paymongo',
                transaction_id: transactionId,
                gateway_response: paymentData,
                status: 'failed'
              });
          }
        } catch (dbError) {
          console.log('Payments table may not exist yet');
        }
        
        // Send failure notification email
        if (email) {
          await sendEmail({
            to: email,
            subject: 'Payment Failed - Kina Resort',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="background:#e74c3c;color:#fff;padding:16px;border-radius:8px 8px 0 0;margin:0;">Payment Failed</h2>
                <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
                  <p>Dear ${booking.guest_name || 'Guest'},</p>
                  <p>Unfortunately, your payment for booking ${bookingId} could not be processed.</p>
                  <p><strong>Booking ID:</strong> ${bookingId}</p>
                  <p>Please try again or contact us for assistance.</p>
                  <p style="margin-top:20px;">Thank you,<br>Kina Resort</p>
                </div>
              </div>
            `
          });
        }
        
        console.log('Payment failed for booking:', bookingId);
      } catch (dbError) {
        console.error('Error updating failed payment:', dbError);
      }
      
    } else if (eventType === 'payment.refunded' || eventType === 'payment.refund.updated') {
      // Payment refunded
      try {
        await supabase
          .from('bookings')
          .update({
            payment_status: 'refunded',
            updated_at: new Date().toISOString()
          })
          .eq('id', bookingId);
        
        // Update payment record
        const transactionId = paymentData.id || paymentData.attributes?.id;
        
        try {
          const { data: existingPayment } = await supabase
            .from('payments')
            .select('id')
            .eq('transaction_id', transactionId)
            .single();
          
          if (existingPayment) {
            await supabase
              .from('payments')
              .update({
                status: 'refunded',
                gateway_response: paymentData,
                updated_at: new Date().toISOString()
              })
              .eq('id', existingPayment.id);
          }
        } catch (dbError) {
          console.log('Error updating refund status in payments table');
        }
        
        // Send refund notification email
        if (email) {
          const refundAmount = paymentData.attributes?.amount 
            ? paymentData.attributes.amount / 100 
            : paymentData.amount 
            ? paymentData.amount / 100 
            : totalCost;
          
          await sendEmail({
            to: email,
            subject: 'Payment Refunded - Kina Resort',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="background:#f39c12;color:#fff;padding:16px;border-radius:8px 8px 0 0;margin:0;">Payment Refunded</h2>
                <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
                  <p>Dear ${booking.guest_name || 'Guest'},</p>
                  <p>Your payment for booking ${bookingId} has been refunded.</p>
                  <p><strong>Refund Amount:</strong> ₱${refundAmount.toFixed(2)}</p>
                  <p><strong>Booking ID:</strong> ${bookingId}</p>
                  <p>The refund will be processed to your original payment method within 5-7 business days.</p>
                  <p style="margin-top:20px;">Thank you,<br>Kina Resort</p>
                </div>
              </div>
            `
          });
        }
        
        console.log('Payment refunded for booking:', bookingId);
      } catch (dbError) {
        console.error('Error updating refund status:', dbError);
      }
    }
    
    res.json({ received: true, event: eventType, bookingId });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Payment success page
app.get('/payment-success', async (req, res) => {
  const bookingId = req.query.booking_id;
  
  if (bookingId) {
    const { data: booking } = await supabase
      .from('bookings')
      .select('*, users(email)')
      .eq('id', bookingId)
      .single();
    
    if (booking) {
      const email = booking.users?.email || booking.guest_email || booking.email || '';
      return res.send(`
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; text-align: center;">
          <h2 style="color: #27ae60; font-size: 32px;">✅ Payment Successful!</h2>
          <p style="font-size: 18px; margin: 20px 0;">Your payment has been processed successfully.</p>
          <p>A confirmation receipt has been sent to <strong>${email}</strong></p>
          <p style="margin-top: 30px;"><strong>Booking ID:</strong> ${bookingId}</p>
          <div style="margin-top: 40px; padding: 20px; background: #f5f7fb; border-radius: 8px;">
            <p><strong>Check-in:</strong> ${new Date(booking.check_in).toLocaleDateString()}</p>
            <p><strong>Check-out:</strong> ${new Date(booking.check_out).toLocaleDateString()}</p>
          </div>
        </div>
      `);
    }
  }
  
  res.send('<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; text-align: center;"><h2>Payment Successful!</h2><p>Thank you for your payment.</p></div>');
});

// Helper function to generate payment receipt HTML
function generatePaymentReceiptHTML(booking, amount, paymentMethod) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .header { background: linear-gradient(135deg, #27ae60 0%, #2ecc71 100%); color: white; padding: 30px; text-align: center; border-radius: 8px 8px 0 0; }
        .content { background: #f9fafb; padding: 30px; border-radius: 0 0 8px 8px; }
        .details-box { background: white; padding: 20px; border-radius: 8px; margin: 20px 0; }
        .detail-row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #eee; }
        .detail-row:last-child { border-bottom: none; }
        .total-box { background: #27ae60; color: white; padding: 20px; border-radius: 8px; margin-top: 20px; text-align: center; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>✅ Payment Confirmed</h1>
          <p>Kina Resort</p>
        </div>
        <div class="content">
          <p>Dear ${booking.guest_name},</p>
          <p>Your payment has been successfully processed.</p>
          
          <div class="details-box">
            <h2>Payment Details</h2>
            <div class="detail-row">
              <span>Payment Method:</span>
              <span><strong>${paymentMethod.toUpperCase()}</strong></span>
            </div>
            <div class="detail-row">
              <span>Booking ID:</span>
              <span>${booking.id}</span>
            </div>
            <div class="detail-row">
              <span>Transaction Date:</span>
              <span>${new Date().toLocaleString()}</span>
            </div>
          </div>
          
          <div class="details-box">
            <h2>Booking Details</h2>
            <div class="detail-row">
              <span>Check-in:</span>
              <span>${new Date(booking.check_in).toLocaleDateString()}</span>
            </div>
            <div class="detail-row">
              <span>Check-out:</span>
              <span>${new Date(booking.check_out).toLocaleDateString()}</span>
            </div>
            <div class="detail-row">
              <span>Room Type:</span>
              <span>${booking.room_type}</span>
            </div>
            ${booking.booking_time ? `
            <div class="detail-row">
              <span>Booking Time:</span>
              <span>${booking.booking_time}</span>
            </div>
            ` : ''}
          </div>
          
          <div class="total-box">
            <h3>Amount Paid</h3>
            <p style="font-size: 32px; font-weight: 700; margin: 0;">₱${amount.toFixed(2)}</p>
          </div>
          
          <p style="margin-top: 20px;">Thank you for choosing Kina Resort!</p>
        </div>
      </div>
    </body>
    </html>
  `;
}

// Serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/index.html'));
});

// Test Supabase connection on startup
async function testSupabaseConnection() {
  try {
    console.log('Testing Supabase connection...');
    const { data, error } = await supabase.from('users').select('count').limit(1);
    if (error) {
      console.error('❌ Supabase connection FAILED:', error.message);
      console.error('   Please check your SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env');
    } else {
      console.log('✅ Supabase connection successful');
    }
  } catch (err) {
    console.error('❌ Supabase connection error:', err.message);
  }
}

// Start server
app.listen(PORT, async () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Access the application at: http://localhost:${PORT}`);
  await testSupabaseConnection();
});
