import { createContext, useContext, useState, useEffect } from 'react';
import { authAPI } from '../services/api';
import toast from 'react-hot-toast';

const AuthContext = createContext(null);

const getStoredUser = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const AuthProvider = ({ children }) => {
  const initialToken = localStorage.getItem('token');
  const initialUser = getStoredUser();

  const [user, setUser] = useState(initialUser);
  const [loading, setLoading] = useState(Boolean(initialToken) && !initialUser);
  const [isAuthenticated, setIsAuthenticated] = useState(Boolean(initialToken));

  useEffect(() => {
    checkAuth();
  }, []);

  const clearLocalAuth = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    setIsAuthenticated(false);
  };

  const verifySession = async ({ background = false } = {}) => {
    try {
      const response = await authAPI.getMe();
      const serverUser = response?.data?.data?.user || null;
      if (serverUser) {
        setUser(serverUser);
        setIsAuthenticated(true);
        localStorage.setItem('user', JSON.stringify(serverUser));
      }
    } catch (error) {
      const status = error?.response?.status;

      // Only hard-logout for explicit auth failures.
      if (status === 401 || status === 403) {
        clearLocalAuth();
        return;
      }

      // For transient network/cold-start issues, keep cached auth.
      if (!background && localStorage.getItem('token')) {
        const cachedUser = getStoredUser();
        if (cachedUser) {
          setUser(cachedUser);
          setIsAuthenticated(true);
        }
      }
    }
  };

  const checkAuth = async () => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      setUser(null);
      setIsAuthenticated(false);
      return;
    }

    const cachedUser = getStoredUser();
    if (cachedUser) {
      // Fast path: restore UI from cache and verify in background.
      setUser(cachedUser);
      setIsAuthenticated(true);
      setLoading(false);
      verifySession({ background: true });
      return;
    }

    setLoading(true);
    await verifySession();
    setLoading(false);
  };

  const login = async (email, password) => {
    try {
      const response = await authAPI.login({ email, password });
      const { token, user } = response.data.data;
      
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
      
      setUser(user);
      setIsAuthenticated(true);
      
      toast.success('Login successful!');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Login failed';
      toast.error(message);
      return { success: false, message };
    }
  };

  const register = async (name, email, password) => {
    try {
      const response = await authAPI.register({ name, email, password });
      const { token, user } = response.data.data;
      
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
      
      setUser(user);
      setIsAuthenticated(true);
      
      toast.success('Registration successful!');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Registration failed';
      toast.error(message);
      return { success: false, message };
    }
  };

  const logout = () => {
    clearLocalAuth();
    localStorage.removeItem('currentWorkspace');
    localStorage.removeItem('currentClient');
    toast.success('Logged out successfully');
  };

  const forgotPassword = async (email) => {
    try {
      await authAPI.forgotPassword({ email });
      toast.success('OTP sent to your email!');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to send OTP';
      toast.error(message);
      return { success: false, message };
    }
  };

  const verifyOTP = async (email, otp) => {
    try {
      const response = await authAPI.verifyOTP({ email, otp });
      return { success: true, resetToken: response.data.data.resetToken };
    } catch (error) {
      const message = error.response?.data?.message || 'Invalid OTP';
      toast.error(message);
      return { success: false, message };
    }
  };

  const resetPassword = async (resetToken, newPassword) => {
    try {
      await authAPI.resetPassword({ resetToken, newPassword });
      toast.success('Password reset successful! Please login.');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Password reset failed';
      toast.error(message);
      return { success: false, message };
    }
  };

  const updateProfile = async (data) => {
    try {
      const response = await authAPI.updateProfile(data);
      setUser(response.data.data.user);
      toast.success('Profile updated!');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Update failed';
      toast.error(message);
      return { success: false, message };
    }
  };

  const value = {
    user,
    loading,
    isAuthenticated,
    login,
    register,
    logout,
    forgotPassword,
    verifyOTP,
    resetPassword,
    updateProfile,
    checkAuth,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
