const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name cannot exceed 80 characters']
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
        'Please fill a valid email address'
      ]
    },

    passwordHash: {
      type: String,
      required: [true, 'Password is required']
    },

    // User roles:
    // STUDENT  -> Student dashboard and student features
    // COMPANY  -> Company/interviewer dashboard and company features
    // ADMIN    -> Platform administration dashboard
    accountRole: {
      type: String,
      enum: ['STUDENT', 'COMPANY', 'ADMIN'],
      default: 'STUDENT',
      required: true,
      index: true
    },

    avatarUrl: {
      type: String,
      default: null
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true
    },

    isEmailVerified: {
      type: Boolean,
      default: false
    },

    emailVerificationTokenHash: {
      type: String,
      default: null
    },

    emailVerificationExpiresAt: {
      type: Date,
      default: null
    },

    passwordResetTokenHash: {
      type: String,
      default: null
    },

    passwordResetExpiresAt: {
      type: Date,
      default: null
    },

    // Incremented on logout-all, password reset, or deactivation to immediately revoke active access tokens
    tokenVersion: {
      type: Number,
      default: 0
    },

    failedLoginAttempts: {
      type: Number,
      default: 0
    },

    lockUntil: {
      type: Date,
      default: null
    },

    lastLoginAt: {
      type: Date,
      default: null
    },

    preferences: {
      preferredLanguage: { type: String, default: 'javascript' },
      preferredCameraLabel: { type: String, default: '' },
      preferredMicLabel: { type: String, default: '' },
      emailNotifications: { type: Boolean, default: true }
    },

    defaultResumeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Resume',
      default: null
    }
  },
  {
    timestamps: true
  }
);

userSchema.pre('save', async function (next) {
  if (!this.isModified('passwordHash')) {
    return next();
  }

  try {
    const salt = await bcrypt.genSalt(10);
    this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
    next();
  } catch (error) {
    next(error);
  }
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.passwordHash);
};

userSchema.methods.isLocked = function () {
  return Boolean(this.lockUntil && this.lockUntil.getTime() > Date.now());
};

const User = mongoose.model('User', userSchema);

module.exports = User;
