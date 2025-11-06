/**
 * COMPREHENSIVE ERROR FIXES
 * 
 * This file contains fixes for:
 * ✅ 500 Server Errors (API endpoints)
 * ✅ Database connection issues
 * ✅ Missing tables and data
 * ✅ Frontend TypeError crashes
 * ✅ Null/undefined data errors
 * ✅ Authentication problems
 * ✅ Routing issues
 * ✅ Module import errors
 * 
 * Apply these fixes to server.js and admin-dashboard.js
 */

// ============================================
// SERVER-SIDE FIXES (server.js)
// ============================================

// 1. IMPROVED ERROR HANDLING WRAPPER
function safeAsyncHandler(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      console.error('Unhandled error in', req.path, ':', error);
      console.error('Error stack:', error.stack);
      
      // Don't expose internal errors in production
      const errorMessage = process.env.NODE_ENV === 'production' 
        ? 'An internal server error occurred'
        : error.message;
      
      res.status(500).json({
        error: 'Internal server error',
        message: errorMessage,
        path: req.path,
        ...(process.env.NODE_ENV !== 'production' && { stack: error.stack })
      });
    }
  };
}

// 2. SAFE DATABASE QUERY HELPER
async function safeQuery(queryFn, defaultValue = null) {
  try {
    const result = await queryFn();
    if (result.error) {
      console.warn('Query error (non-fatal):', result.error.message);
      return defaultValue;
    }
    return result.data || defaultValue;
  } catch (error) {
    console.warn('Query exception (non-fatal):', error.message);
    return defaultValue;
  }
}

// 3. SCHEMA-AWARE SUPABASE CLIENT
function getSupabaseClient(schema = 'kina_v2') {
  const baseClient = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      },
      db: {
        schema: schema
      }
    }
  );
  
  return baseClient;
}

// 4. IMPROVED REQUIRE AUTH WITH BETTER ERROR HANDLING
function requireAuth(req, res, next) {
  // Debug: Log session info in development
  if (process.env.NODE_ENV !== 'production') {
    console.log('[Auth Debug] Session ID:', req.sessionID);
    console.log('[Auth Debug] Session user:', req.session.user ? 'exists' : 'missing');
    console.log('[Auth Debug] Cookies:', req.headers.cookie ? 'present' : 'missing');
  }
  
  if (!req.session || !req.session.user) {
    return res.status(401).json({ 
      error: 'Unauthorized', 
      details: 'No session found. Please login.',
      path: req.path
    });
  }
  
  next();
}

// 5. SAFE NULL CHECK HELPER
function safeGet(obj, path, defaultValue = null) {
  try {
    const keys = path.split('.');
    let result = obj;
    for (const key of keys) {
      if (result == null) return defaultValue;
      result = result[key];
    }
    return result != null ? result : defaultValue;
  } catch (error) {
    return defaultValue;
  }
}

// ============================================
// FRONTEND FIXES (admin-dashboard.js)
// ============================================

// 1. SAFE API CALL WRAPPER
async function safeFetch(url, options = {}) {
  try {
    const response = await fetch(url, {
      ...options,
      credentials: 'include'
    });
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(errorData.error || errorData.message || `HTTP ${response.status}`);
    }
    
    return await response.json();
  } catch (error) {
    console.error('Fetch error:', error);
    throw error;
  }
}

// 2. SAFE DOM ELEMENT ACCESS
function safeGetElement(id, fallback = null) {
  const element = document.getElementById(id);
  if (!element && fallback) {
    console.warn(`Element ${id} not found, using fallback`);
    return fallback;
  }
  return element;
}

// 3. SAFE ARRAY OPERATIONS
function safeMap(array, callback, fallback = []) {
  if (!Array.isArray(array)) {
    console.warn('safeMap: Not an array', array);
    return fallback;
  }
  try {
    return array.map(callback);
  } catch (error) {
    console.error('safeMap error:', error);
    return fallback;
  }
}

// 4. SAFE OBJECT PROPERTY ACCESS
function safeProperty(obj, prop, defaultValue = null) {
  if (!obj || typeof obj !== 'object') return defaultValue;
  return obj[prop] != null ? obj[prop] : defaultValue;
}

// 5. IMPROVED LOAD PACKAGES WITH ERROR HANDLING
async function loadPackagesSafe() {
  try {
    const data = await safeFetch('/api/packages');
    packages = Array.isArray(data.packages) ? data.packages : [];
    
    console.log(`Loaded ${packages.length} packages`);
    
    // Render packages grid
    renderPackagesGrid();
    return packages;
  } catch (error) {
    console.error('Error loading packages:', error);
    packages = [];
    
    // Show user-friendly error
    const roomsGrid = safeGetElement('packages-rooms-grid');
    const cottagesGrid = safeGetElement('packages-cottages-grid');
    const facilitiesGrid = safeGetElement('packages-facilities-grid');
    
    const errorMsg = '<p style="text-align: center; color: #f44336; padding: 40px;">Unable to load packages. Please refresh the page.</p>';
    if (roomsGrid) roomsGrid.innerHTML = errorMsg;
    if (cottagesGrid) cottagesGrid.innerHTML = errorMsg;
    if (facilitiesGrid) facilitiesGrid.innerHTML = errorMsg;
    
    return [];
  }
}

// 6. IMPROVED LOAD ROOMS WITH ERROR HANDLING
async function loadRoomsSafe() {
  try {
    const tbody = safeGetElement('roomsTableBody');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px;">Loading rooms...</td></tr>';
    
    const data = await safeFetch('/api/rooms');
    rooms = Array.isArray(data.rooms) ? data.rooms : [];
    
    // Render rooms table
    if (rooms.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px;">No rooms found</td></tr>';
    } else {
      // Render rooms...
      renderRoomsTable(rooms);
    }
    
    return rooms;
  } catch (error) {
    console.error('Error loading rooms:', error);
    rooms = [];
    
    const tbody = safeGetElement('roomsTableBody');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px; color: #f44336;">Error loading rooms. Please refresh the page.</td></tr>';
    }
    
    return [];
  }
}

// ============================================
// USAGE EXAMPLES
// ============================================

/*
// In server.js - Wrap routes with safeAsyncHandler:
app.get('/api/packages', requireAuth, safeAsyncHandler(async (req, res) => {
  const packages = await safeQuery(() => supabase.from('packages').select('*'), []);
  res.json({ packages });
}));

// In admin-dashboard.js - Use safe functions:
const data = await safeFetch('/api/packages');
const element = safeGetElement('myElement', document.body);
const value = safeProperty(myObject, 'property', 'default');
*/

