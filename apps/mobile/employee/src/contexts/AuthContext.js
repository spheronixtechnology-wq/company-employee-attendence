import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import api from '../lib/api';
import {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  getUserSession,
  setUserSession,
  clearAllSessionData,
} from '../lib/storage';
import { getDeviceInfo } from '../lib/device';
import { registerForPush, unregisterPush } from '../lib/push';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Restore authenticated session on app launch
  const restoreSession = useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) {
        setUser(null);
        setLoading(false);
        return;
      }

      // Check if we have an immediate cached session to render fast
      const cached = await getUserSession();
      if (cached) {
        setUser(cached);
      }

      // Verify token with backend /api/auth/me
      const res = await api.get('/auth/me');
      const freshUser = res.data?.data?.user;
      if (freshUser) {
        setUser(freshUser);
        await setUserSession(freshUser);
      } else {
        await clearAllSessionData();
        setUser(null);
      }
    } catch (err) {
      console.log('[Auth] Session restore failed (token invalid or expired):', err.userMessage || err.message);
      await clearAllSessionData();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  // Once someone is signed in, turn on phone push notifications for them.
  useEffect(() => {
    if (user?._id || user?.id) registerForPush();
  }, [user?._id, user?.id]);

  /**
   * Login user with device binding context
   */
  const login = async (email, password, extraData = {}) => {
    const devInfo = await getDeviceInfo();
    const payload = {
      email: email.trim().toLowerCase(),
      password,
      deviceFingerprint: extraData.deviceFingerprint || devInfo.fingerprint,
      deviceLabel: extraData.deviceLabel || devInfo.deviceLabel,
      isMobile: true,
      ...extraData,
    };

    const res = await api.post('/auth/login', payload);
    const data = res.data?.data;
    
    // Handle MFA Requirement for Managers
    if (data?.mfaRequired) {
      return { mfaRequired: true, ...data };
    }

    const loggedUser = data?.user;
    const token = data?.token;

    // Strict UI-to-Backend role validation (Zero-Regression security flow)
    if (extraData.expectedRole && loggedUser?.role) {
      const isManagerOrAdmin = extraData.expectedRole === 'manager' && (loggedUser.role === 'manager' || loggedUser.role === 'admin');
      if (extraData.expectedRole !== loggedUser.role && !isManagerOrAdmin) {
        const error = new Error(`Access Denied: You selected ${extraData.expectedRole} but this account is registered as a ${loggedUser.role}.`);
        error.isRoleMismatch = true;
        throw error;
      }
    }

    if (token) {
      await setAuthToken(token);
    }
    if (loggedUser) {
      setUser(loggedUser);
      await setUserSession(loggedUser);
    }

    return loggedUser;
  };

  /**
   * Second step after the password. proof is { otp } or { recoveryCode }. The first time (enrolled: false)
   * it finishes the setup; onRecoveryCodes(codes) must then resolve once the person has saved them.
   */
  const verifyMfaLogin = async (tempToken, proof, extraData = {}) => {
    const res = await api.post(extraData.enrolled === false ? '/auth/mfa/setup-verify' : '/auth/mfa/verify', { tempToken, ...proof });
    const data = res.data?.data;
    if (data?.recoveryCodes?.length && extraData.onRecoveryCodes) await extraData.onRecoveryCodes(data.recoveryCodes);
    const loggedUser = data?.user;
    const token = data?.token;
    
    // Strict UI-to-Backend role validation
    if (extraData.expectedRole && loggedUser?.role) {
      const isManagerOrAdmin = extraData.expectedRole === 'manager' && (loggedUser.role === 'manager' || loggedUser.role === 'admin');
      if (extraData.expectedRole !== loggedUser.role && !isManagerOrAdmin) {
        const error = new Error(`Access Denied: You selected ${extraData.expectedRole} but this account is registered as a ${loggedUser.role}.`);
        error.isRoleMismatch = true;
        throw error;
      }
    }

    if (token) {
      await setAuthToken(token);
    }
    if (loggedUser) {
      setUser(loggedUser);
      await setUserSession(loggedUser);
    }

    return loggedUser;
  };

  /**
   * Log out user and clear all secure storage
   */
  const logout = async () => {
    try {
      await unregisterPush();
      await api.post('/auth/logout').catch(() => {});
    } finally {
      await clearAllSessionData();
      setUser(null);
    }
  };

  /**
   * Update user in state and persist to secure storage.
   * Called directly by ProfileScreen after a successful profile save,
   * or by the socket listener when another device updates the profile.
   */
  const updateUserLocally = useCallback(async (updatedUser) => {
    if (!updatedUser) return;
    setUser(updatedUser);
    await setUserSession(updatedUser);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, verifyMfaLogin, logout, setUser, updateUserLocally, restoreSession }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
