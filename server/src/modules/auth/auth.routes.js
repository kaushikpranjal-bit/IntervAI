const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  registerUser,
  loginUser,
  refreshTokenHandler,
  logoutUser,
  logoutAllDevices,
  getCsrfToken,
  forgotPassword,
  resendVerification,
  resetPassword,
  verifyEmail,
  getMe,
  updateProfile,
  changePassword,
  uploadProfileResume,
  getProfileResume,
  downloadProfileResume,
  deleteProfileResume
} = require('./auth.controller');

const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const { requireCsrfForCookieAuth } = require('../../shared/middlewares/csrf.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');
const {
  registerSchema,
  loginSchema,
  refreshSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  updateProfileSchema,
  changePasswordSchema
} = require('./auth.validation');

const authRateLimiter = (max = 20, message = 'Too many attempts. Please try again later.') =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ success: false, message });
    }
  });

const loginLimiter = authRateLimiter(20, 'Too many login attempts. Please try again later.');
const registerLimiter = authRateLimiter(15, 'Too many registration attempts. Please try again later.');
const resetLimiter = authRateLimiter(10, 'Too many password reset requests. Please try again later.');

router.get('/csrf-token', getCsrfToken);
router.post('/register', registerLimiter, validateBody(registerSchema), registerUser);
router.post('/login', loginLimiter, validateBody(loginSchema), loginUser);
router.post('/refresh', requireCsrfForCookieAuth, validateBody(refreshSchema), refreshTokenHandler);
router.post('/logout', requireCsrfForCookieAuth, logoutUser);
router.post('/logout-all', authMiddleware, logoutAllDevices);
router.post('/forgot-password', resetLimiter, validateBody(forgotPasswordSchema), forgotPassword);
router.post('/resend-verification', resetLimiter, validateBody(forgotPasswordSchema), resendVerification);
router.post('/reset-password', resetLimiter, validateBody(resetPasswordSchema), resetPassword);
router.post('/verify-email', validateBody(verifyEmailSchema), verifyEmail);
router.get('/me', authMiddleware, getMe);
router.patch('/profile', authMiddleware, validateBody(updateProfileSchema), updateProfile);
router.post('/change-password', authMiddleware, validateBody(changePasswordSchema), changePassword);
router.post('/resume/upload', authMiddleware, resumeUpload.single('resume'), uploadProfileResume);
router.get('/resume', authMiddleware, getProfileResume);
router.get('/resume/download', authMiddleware, downloadProfileResume);
router.delete('/resume', authMiddleware, deleteProfileResume);

module.exports = router;
