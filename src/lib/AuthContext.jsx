import React, { createContext, useState, useContext, useEffect } from 'react';
import { api } from "@/api/client";
import { startSync } from '@/offline/sync';
import { warmUp } from '@/offline/warmup';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [isLoadingPublicSettings, setIsLoadingPublicSettings] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [session, setSession] = useState(null); // Shop session from resolveSession
  const [appPublicSettings, setAppPublicSettings] = useState({ id: 'jewelcore', public_settings: { auth_required: true } });

  useEffect(() => {
    checkAppState();
  }, []);

  const checkAppState = async () => {
    try {
      setAuthError(null);
      const token = api.auth.getToken();
      if (token) {
        await checkUserAuth();
      } else {
        setIsLoadingAuth(false);
        setIsAuthenticated(false);
        setAuthChecked(true);
      }
    } catch (error) {
      console.error('App state check failed:', error);
      setIsLoadingAuth(false);
      setAuthChecked(true);
    }
  };

  const checkUserAuth = async () => {
    try {
      // Now check if the user is authenticated
      setIsLoadingAuth(true);
      const currentUser = await api.auth.me();
      // Resolve shop session for multi-tenant role + onboarding status
      let sessionData = null;
      try {
        const res = await api.functions.invoke("resolveSession");
        sessionData = res.data;
      } catch (e) { console.error("Session resolution failed:", e); }
      if (sessionData?.authenticated) {
        setSession(sessionData);
        setUser({ ...currentUser, ...sessionData.user });
        if (sessionData.shop?.id) {
          api.shops.setActiveShopId(sessionData.shop.id);
        }
      } else {
        setUser(currentUser);
      }
      setIsAuthenticated(true);
      setIsLoadingAuth(false);
      setAuthChecked(true);
      setAuthError(null);
      // Offline support: send queued changes, then copy the shop's data to this device.
      startSync();
      warmUp(api).catch(() => {});
    } catch (error) {
      console.error('User auth check failed:', error);
      // Only a refused token signs the user out. No connection (and no cached session) just shows the login page
      // without destroying the token, so the next start with internet — or with a cached session — works again.
      if (error.status === 401 || error.status === 403) api.auth.setToken(null);
      setUser(null);
      setSession(null);
      setIsAuthenticated(false);
      setIsLoadingAuth(false);
      setAuthChecked(true);
      
      // If user auth fails, it might be an expired token
      if (error.status === 401 || error.status === 403) {
        setAuthError({
          type: 'auth_required',
          message: 'Authentication required'
        });
      }
    }
  };

  const switchShop = async (shopId) => {
    try {
      setIsLoadingAuth(true);
      await api.shops.switchShop(shopId);
      api.shops.setActiveShopId(shopId);
      await checkUserAuth();
      // Reload active route data
      window.location.reload();
    } catch (err) {
      console.error('Failed to switch shop:', err);
      setIsLoadingAuth(false);
      throw err;
    }
  };

  // Resolves after the device copy is wiped (api.auth.logout), so callers can navigate safely afterwards.
  const logout = async (shouldRedirect = true) => {
    setUser(null);
    setIsAuthenticated(false);
    setSession(null);
    setAuthError(null);
    api.shops.setActiveShopId(null);
    api.auth.setToken(null);
    
    if (shouldRedirect) {
      // Safe, clean redirect to /login
      await api.auth.logout('/login');
    } else {
      // Just remove the token without redirect
      await api.auth.logout();
    }
  };

  const navigateToLogin = (targetPath) => {
    if (typeof window === 'undefined') return;
    // Rule 1: Never redirect to login if we are already on login
    if (window.location.pathname === '/login' || window.location.pathname.startsWith('/login/')) {
      return;
    }
    const safeTarget = targetPath || (window.location.pathname !== '/login' ? window.location.pathname + window.location.search : '/');
    api.auth.redirectToLogin(safeTarget);
  };

  return (
    <AuthContext.Provider value={{ 
      user, 
      isAuthenticated, 
      isLoadingAuth,
      isLoadingPublicSettings,
      authError,
      appPublicSettings,
      authChecked,
      session,
      activeShop: session?.shop || null,
      shops: session?.shops || [],
      switchShop,
      logout,
      navigateToLogin,
      checkUserAuth,
      checkAppState
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};