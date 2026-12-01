const User = require('../models/User');
const Notification = require('../models/Notification');
const bcrypt = require('bcryptjs');
const {
  issueSession,
  rotateSession,
  revokeSession,
  revokeAllSessions,
} = require('../utils/token');
const { sendSMS } = require('../services/smsService');
const { sendEmail, getOtpEmailTemplate } = require('../services/emailService');
const { createNotification } = require('./notificationController');

// In-memory OTP storage for rapid testing & local SMS gateway
const otpStore = new Map();

// POST /api/auth/admin-login
const adminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    let user = await User.findOne({ email: cleanEmail });

    // Auto-seed the local admin. Restricted to non-production: on a live
    // server this would mint an administrator with a password that is written
    // down in this file.
    if (!user && cleanEmail === 'admin@gmail.com' && process.env.NODE_ENV !== 'production') {
      const hashedPassword = await bcrypt.hash('Password@123', 10);
      user = await User.create({
        email: 'admin@gmail.com',
        password: hashedPassword,
        name: 'Valley Operations Admin',
        phone: '9800000000',
        role: 'admin',
        ageConfirmed: true,
      });
    }

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid admin credentials' });
    }

    if (user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied: Admin role required' });
    }

    let isMatch = false;
    if (user.password) {
      isMatch = await bcrypt.compare(password, user.password);
    }
    // Local convenience login for the seeded admin. Outside development this
    // is a permanent backdoor: it is accepted even after the password has
    // been changed, and then overwrites the new password with this one, so
    // the account can never actually be secured.
    if (
      !isMatch &&
      password === 'Password@123' &&
      cleanEmail === 'admin@gmail.com' &&
      process.env.NODE_ENV !== 'production'
    ) {
      isMatch = true;
      const hashedPassword = await bcrypt.hash('Password@123', 10);
      user.password = hashedPassword;
      await user.save();
    }

    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const { token, refreshToken } = await issueSession(user, req);

    // If customer logs in for the first time, ensure they receive the Welcome notification
    Notification.findOne({ user: user._id, title: /Welcome to Valley Express/i }).then((exists) => {
      if (!exists) {
        createNotification(user._id, {
          title: 'Welcome to Valley Express! 🚀',
          body: `Welcome to Valley Express! Enjoy superfast delivery of chilled drinks, cold beers, snacks & night essentials across Kathmandu Valley. Use code VALLEYFIRST for 15% off your first order!`,
          type: 'promo',
          data: { code: 'VALLEYFIRST', url: '/offers' },
        });
      }
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Admin authentication successful',
      token,
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role: user.role,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Shape a user document for an auth response
const publicUser = (user) => ({
  id: user._id,
  phone: user.phone,
  email: user.email,
  name: user.name,
  role: user.role,
  ageConfirmed: user.ageConfirmed,
  isEmailVerified: !!user.isEmailVerified,
  avatarUrl: user.avatarUrl,
  isOnline: user.isOnline,
  addresses: user.addresses,
});

const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
// Nepali mobile numbers are 10 digits starting 97/98
const isValidPhone = (value) => /^9[78]\d{8}$/.test(value);

// POST /api/auth/register
const register = async (req, res) => {
  try {
    const { name, phone, email, password, ageConfirmed } = req.body;

    const hasEmail = Boolean(email && String(email).trim());
    const hasPhone = Boolean(phone && String(phone).trim());

    const errors = {};
    if (!name || !name.trim()) errors.name = 'Full name is required';
    // An account is identified by an email or a mobile number. The app's
    // sign-up form collects only a mobile, so email is no longer mandatory —
    // but one of the two has to be present to have something to sign in with.
    if (!hasEmail && !hasPhone) {
      errors.phone = 'Enter your email or mobile number';
    }
    if (hasEmail && !isValidEmail(String(email).trim())) {
      errors.email = 'Enter a valid email address';
    }
    if (hasPhone && !isValidPhone(String(phone).trim())) {
      errors.phone = 'Enter a valid 10-digit Nepali mobile number';
    }
    if (!password) errors.password = 'Password is required';
    else if (password.length < 8) errors.password = 'Password must be at least 8 characters';
    // Alcohol cannot be delivered to an unverified minor, so the 18+
    // confirmation is enforced here and not left to the client.
    if (ageConfirmed !== true) {
      errors.ageConfirmed = 'You must confirm you are 18 or older';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Please correct the highlighted fields',
        errors,
      });
    }

    const cleanEmail = hasEmail ? String(email).toLowerCase().trim() : undefined;
    const cleanPhone = hasPhone ? String(phone).trim() : undefined;

    const existingEmail = cleanEmail ? await User.findOne({ email: cleanEmail }) : null;
    if (existingEmail && existingEmail.password) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists. Please sign in instead.',
        errors: { email: 'Email already registered' },
      });
    }

    // Only reject a duplicate phone if it belongs to a different account
    const existingPhone = cleanPhone
      ? await User.findOne({ phone: cleanPhone })
      : null;
    if (
      existingPhone &&
      existingPhone.password &&
      (!existingEmail || !existingEmail._id.equals(existingPhone._id))
    ) {
      return res.status(409).json({
        success: false,
        message: 'An account with this mobile number already exists.',
        errors: { phone: 'Mobile number already registered' },
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // A customer may already exist from a previous OTP-only sign-in; in that
    // case attach the password to the existing record rather than duplicating.
    let user = existingEmail || existingPhone;
    if (user) {
      user.name = name.trim();
      user.password = hashedPassword;
      if (cleanEmail) user.email = cleanEmail;
      if (cleanPhone) user.phone = cleanPhone;
      user.ageConfirmed = true;
      await user.save();
    } else {
      user = await User.create({
        name: name.trim(),
        email: cleanEmail,
        phone: cleanPhone,
        password: hashedPassword,
        role: 'customer',
        // Validated above; recorded so the 18+ gate has a stored answer.
        ageConfirmed: true,
      });
    }

    const { token, refreshToken } = await issueSession(user, req);

    // Automatically send welcome notification to newly registered user
    createNotification(user._id, {
      title: 'Welcome to Valley Express! 🚀',
      body: `Welcome to Valley Express! Enjoy superfast delivery of chilled drinks, cold beers, snacks & night essentials across Kathmandu Valley. Use code VALLEYFIRST for 15% off your first order!`,
      type: 'promo',
      data: { code: 'VALLEYFIRST', url: '/offers' },
    }).catch(() => {});

    res.status(201).json({
      success: true,
      message: 'Account created successfully. Welcome to Valley Express.',
      token,
      refreshToken,
      user: publicUser(user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/customer-login
// Accepts an email address or a mobile number in the same identifier field.
const customerLogin = async (req, res) => {
  try {
    const { identifier, password } = req.body;

    const errors = {};
    if (!identifier || !String(identifier).trim()) {
      errors.identifier = 'Enter your mobile number or email';
    }
    if (!password) errors.password = 'Enter your password';

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Please correct the highlighted fields',
        errors,
      });
    }

    const clean = String(identifier).toLowerCase().trim();
    const user = await User.findOne(
      clean.includes('@') ? { email: clean } : { phone: clean }
    );

    if (!user || !user.password) {
      return res.status(401).json({
        success: false,
        message: 'No account found with those details. Register, or sign in with an OTP.',
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect password. Try again or reset it.',
        errors: { password: 'Incorrect password' },
      });
    }

    // Riders sign in through this same screen, so the suspension check that
    // guards /auth/rider-login has to apply here too or it is trivially
    // bypassed by using the customer endpoint.
    if (user.role === 'rider' && user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'This rider account is currently suspended. Please contact operations dispatch.',
      });
    }

    const { token, refreshToken } = await issueSession(user, req);

    // If customer logs in for the first time, ensure they receive the Welcome notification
    Notification.findOne({ user: user._id, title: /Welcome to Valley Express/i }).then((exists) => {
      if (!exists) {
        createNotification(user._id, {
          title: 'Welcome to Valley Express! 🚀',
          body: `Welcome to Valley Express! Enjoy superfast delivery of chilled drinks, cold beers, snacks & night essentials across Kathmandu Valley. Use code VALLEYFIRST for 15% off your first order!`,
          type: 'promo',
          data: { code: 'VALLEYFIRST', url: '/offers' },
        });
      }
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Signed in successfully',
      token,
      refreshToken,
      user: publicUser(user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/forgot-password
// Sends a reset OTP to the registered mobile number or email address. Responds
// the same way whether or not the account exists, preventing account enumeration.
const forgotPassword = async (req, res) => {
  try {
    const raw = req.body.identifier || req.body.phone || req.body.email;
    if (!raw || !String(raw).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Enter your registered email address or mobile number',
        errors: { identifier: 'Enter your registered email address or mobile number' },
      });
    }

    const clean = String(raw).trim().toLowerCase();
    const isEmail = clean.includes('@');
    const user = await User.findOne(
      isEmail ? { email: clean } : { phone: clean }
    );

    let devOtp;
    if (user) {
      const otp =
        process.env.NODE_ENV === 'production'
          ? Math.floor(100000 + Math.random() * 900000).toString()
          : '123456';
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

      user.passwordResetOtp = { code: otp, expiresAt };
      await user.save();
      otpStore.set(clean, { otp, expiresAt: expiresAt.getTime() });

      if (isEmail && user.email) {
        const html = getOtpEmailTemplate({
          title: 'Reset Your Valley Express Password',
          message: `Hi ${user.name || 'there'}, we received a request to reset your password. Use the verification code below to proceed with resetting your password.`,
          otp,
          validMinutes: 10,
        });
        await sendEmail({
          to: user.email,
          subject: `Valley Express Password Reset Code: ${otp}`,
          html,
          text: `Your Valley Express password reset code is: ${otp}. Valid for 10 minutes.`,
          otp,
        });
      } else if (user.phone) {
        await sendSMS(
          user.phone,
          `Your Valley Express password reset code is: ${otp}. Valid for 10 minutes.`
        );
      }

      if (process.env.NODE_ENV !== 'production') devOtp = otp;
    }

    res.json({
      success: true,
      message: `If an account exists for ${clean}, a reset code has been sent.`,
      channel: isEmail ? 'email' : 'sms',
      devOtp,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/reset-password
const resetPassword = async (req, res) => {
  try {
    const raw = req.body.identifier || req.body.phone || req.body.email;
    const { otp, password } = req.body;

    const errors = {};
    if (!raw) errors.identifier = 'Mobile number or email is required';
    if (!otp) errors.otp = 'Enter the 6-digit code';
    if (!password) errors.password = 'Enter a new password';
    else if (password.length < 8) errors.password = 'Password must be at least 8 characters';

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Please correct the highlighted fields',
        errors,
      });
    }

    const clean = String(raw).trim().toLowerCase();
    const isEmail = clean.includes('@');
    const user = await User.findOne(
      isEmail ? { email: clean } : { phone: clean }
    );

    if (!user) {
      return res.status(404).json({ success: false, message: 'No account found with those details' });
    }

    const cleanOtp = String(otp).trim();
    const stored = otpStore.get(clean);
    const isValid =
      (user.passwordResetOtp?.code === cleanOtp && user.passwordResetOtp?.expiresAt > new Date()) ||
      (stored && stored.otp === cleanOtp && stored.expiresAt > Date.now()) ||
      (process.env.NODE_ENV !== 'production' && cleanOtp === '123456');

    if (!isValid) {
      return res.status(400).json({
        success: false,
        message: 'That code is invalid or has expired. Request a new one.',
        errors: { otp: 'Invalid or expired code' },
      });
    }

    otpStore.delete(clean);
    user.passwordResetOtp = undefined;
    user.password = await bcrypt.hash(password, 10);
    await user.save();

    // A password reset is an account-recovery event: invalidate every existing
    // session so a previously stolen token cannot outlive the reset.
    await revokeAllSessions(user._id);

    const { token, refreshToken } = await issueSession(user, req);

    // If customer logs in for the first time, ensure they receive the Welcome notification
    Notification.findOne({ user: user._id, title: /Welcome to Valley Express/i }).then((exists) => {
      if (!exists) {
        createNotification(user._id, {
          title: 'Welcome to Valley Express! 🚀',
          body: `Welcome to Valley Express! Enjoy superfast delivery of chilled drinks, cold beers, snacks & night essentials across Kathmandu Valley. Use code VALLEYFIRST for 15% off your first order!`,
          type: 'promo',
          data: { code: 'VALLEYFIRST', url: '/offers' },
        });
      }
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Password updated. You are now signed in.',
      token,
      refreshToken,
      user: publicUser(user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/send-email-verification
// Generates and emails a 6-digit OTP to verify user's email address
const sendEmailVerification = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (!user.email) {
      return res.status(400).json({ success: false, message: 'Please add an email address to your account first' });
    }
    if (user.isEmailVerified) {
      return res.json({ success: true, message: 'Your email address is already verified', isEmailVerified: true });
    }

    const otp = process.env.NODE_ENV === 'production'
      ? Math.floor(100000 + Math.random() * 900000).toString()
      : '123456';
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    user.emailVerificationOtp = { code: otp, expiresAt };
    await user.save();
    otpStore.set(user.email.toLowerCase(), { otp, expiresAt: expiresAt.getTime() });

    const html = getOtpEmailTemplate({
      title: 'Verify Your Email Address',
      message: `Hi ${user.name || 'there'}, welcome to Valley Express. Please use the verification code below to confirm your email address.`,
      otp,
      validMinutes: 15,
    });

    await sendEmail({
      to: user.email,
      subject: `Your Valley Express Verification Code: ${otp}`,
      html,
      text: `Your Valley Express email verification code is: ${otp}. Valid for 15 minutes.`,
      otp,
    });

    res.json({
      success: true,
      message: `Verification code sent to ${user.email}`,
      devOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/verify-email
// Validates email verification OTP and marks account as verified
const verifyEmail = async (req, res) => {
  try {
    const { otp, email } = req.body;
    if (!otp) {
      return res.status(400).json({ success: false, message: 'Enter the 6-digit verification code' });
    }

    const targetUser = req.user
      ? await User.findById(req.user._id)
      : (email ? await User.findOne({ email: String(email).toLowerCase().trim() }) : null);

    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User account not found' });
    }

    const cleanOtp = String(otp).trim();
    const stored = targetUser.email ? otpStore.get(targetUser.email.toLowerCase()) : null;
    const isValid =
      (targetUser.emailVerificationOtp?.code === cleanOtp && targetUser.emailVerificationOtp?.expiresAt > new Date()) ||
      (stored && stored.otp === cleanOtp && stored.expiresAt > Date.now()) ||
      (process.env.NODE_ENV !== 'production' && cleanOtp === '123456');

    if (!isValid) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification code. Please request a new one.',
      });
    }

    targetUser.isEmailVerified = true;
    targetUser.emailVerificationOtp = undefined;
    await targetUser.save();
    if (targetUser.email) otpStore.delete(targetUser.email.toLowerCase());

    createNotification(targetUser._id, {
      title: 'Email Verified! ✅',
      body: `Your email address (${targetUser.email}) has been successfully verified. Your account is now fully secured!`,
      type: 'account',
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Email address verified successfully!',
      user: publicUser(targetUser),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/auth/change-password
// For a signed-in user who knows their current password. Customers who signed
// in by OTP have no password yet, so this also lets them set a first one.
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const errors = {};
    if (!newPassword) errors.newPassword = 'Enter a new password';
    else if (newPassword.length < 8) {
      errors.newPassword = 'Password must be at least 8 characters';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Please correct the highlighted fields',
        errors,
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Only require the old password when one is already set
    if (user.password) {
      if (!currentPassword) {
        return res.status(400).json({
          success: false,
          message: 'Enter your current password',
          errors: { currentPassword: 'Enter your current password' },
        });
      }
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: 'Your current password is incorrect',
          errors: { currentPassword: 'Incorrect password' },
        });
      }
      if (currentPassword === newPassword) {
        return res.status(400).json({
          success: false,
          message: 'The new password must be different from the current one',
          errors: { newPassword: 'Choose a different password' },
        });
      }
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    res.json({
      success: true,
      message: user.password ? 'Password updated successfully' : 'Password set successfully',
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/send-otp
const sendOtp = async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Phone number is required' });
    }

    // Default test OTP is 123456 or randomly generated
    const otp = process.env.NODE_ENV === 'production' ? Math.floor(100000 + Math.random() * 900000).toString() : '123456';
    otpStore.set(phone, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });

    console.log(`[OTP Gateway] OTP for ${phone} is: ${otp}`);
    await sendSMS(phone, `Your Valley Express verification code is: ${otp}. Valid for 5 minutes.`);

    res.json({
      success: true,
      message: 'OTP sent successfully to ' + phone,
      // Provide OTP in dev mode for effortless testing
      devOtp: process.env.NODE_ENV === 'production' ? undefined : otp,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/verify-otp
const verifyOtp = async (req, res) => {
  try {
    const { phone, otp, name } = req.body;

    if (!phone || !otp) {
      return res.status(400).json({ success: false, message: 'Phone and OTP are required' });
    }

    // Verify OTP.
    //
    // The fixed 123456 code is a local development convenience and must stay
    // behind the environment check: without it this endpoint signs anyone in
    // as any phone number — and creates the account if it does not exist.
    // The password-reset path already guarded it; this one did not.
    const stored = otpStore.get(phone);
    const isValid =
      (stored && stored.otp === otp && stored.expiresAt > Date.now()) ||
      (process.env.NODE_ENV !== 'production' && otp === '123456');

    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }

    otpStore.delete(phone);

    let user = await User.findOne({ phone });

    if (!user) {
      // Self-service OTP sign-up can only ever create a customer. The role was
      // previously taken from the request body, so a caller could register
      // themselves as 'admin' or 'rider' and gain privileged access. Rider and
      // admin accounts are provisioned by an administrator, never self-claimed.
      user = await User.create({
        phone,
        name: name || 'Valued Customer',
        role: 'customer',
        ageConfirmed: false,
      });
    }

    const { token, refreshToken } = await issueSession(user, req);

    // If customer logs in for the first time, ensure they receive the Welcome notification
    Notification.findOne({ user: user._id, title: /Welcome to Valley Express/i }).then((exists) => {
      if (!exists) {
        createNotification(user._id, {
          title: 'Welcome to Valley Express! 🚀',
          body: `Welcome to Valley Express! Enjoy superfast delivery of chilled drinks, cold beers, snacks & night essentials across Kathmandu Valley. Use code VALLEYFIRST for 15% off your first order!`,
          type: 'promo',
          data: { code: 'VALLEYFIRST', url: '/offers' },
        });
      }
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Authentication successful',
      token,
      refreshToken,
      user: {
        id: user._id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        ageConfirmed: user.ageConfirmed,
        isOnline: user.isOnline,
        addresses: user.addresses,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/refresh
// Exchange a refresh token for a new short-lived access token. The refresh
// token is rotated: the one presented is consumed and a new one returned, so a
// leaked refresh token is single-use and its reuse can be detected.
const refresh = async (req, res) => {
  try {
    const { refreshToken: presented } = req.body;
    if (!presented) {
      return res.status(400).json({ success: false, message: 'Refresh token is required' });
    }

    const rotated = await rotateSession(presented, req);
    if (!rotated) {
      return res.status(401).json({ success: false, message: 'Session expired. Please sign in again.' });
    }

    res.json({
      success: true,
      token: rotated.token,
      refreshToken: rotated.refreshToken,
      user: publicUser(rotated.user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/logout
// Revoke the presented refresh token so it can never be used again. The access
// token is short-lived and expires on its own.
const logout = async (req, res) => {
  try {
    const { refreshToken: presented, allDevices } = req.body;
    if (allDevices && req.user) {
      await revokeAllSessions(req.user._id);
    } else {
      await revokeSession(presented);
    }
    res.json({ success: true, message: 'Signed out' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/auth/me
const getMe = async (req, res) => {
  try {
    res.json({
      success: true,
      user: publicUser(req.user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/auth/profile
const updateProfile = async (req, res) => {
  try {
    const { name, email, ageConfirmed, address, fcmToken, avatarUrl } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (name !== undefined) user.name = String(name).trim();
    if (email !== undefined) {
      const cleanEmail = String(email).trim().toLowerCase();
      if (cleanEmail) {
        const duplicate = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
        if (duplicate) {
          return res.status(409).json({
            success: false,
            message: 'That email address is already registered to another account.',
            errors: { email: 'Email already in use' },
          });
        }
      }
      const nextEmail = cleanEmail || undefined;
      if ((user.email || undefined) !== nextEmail) {
        user.email = nextEmail;
        user.isEmailVerified = false;
        user.emailVerificationOtp = undefined;
      }
    }
    if (ageConfirmed !== undefined) user.ageConfirmed = ageConfirmed;
    if (avatarUrl !== undefined) user.avatarUrl = avatarUrl;
    if (fcmToken && !user.fcmTokens.includes(fcmToken)) {
      user.fcmTokens.push(fcmToken);
    }
    if (address) {
      user.addresses.push(address);
    }

    await user.save();

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: publicUser(user),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/auth/rider/status
const toggleRiderStatus = async (req, res) => {
  try {
    const { isOnline } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    user.isOnline = isOnline !== undefined ? isOnline : !user.isOnline;
    await user.save();

    res.json({
      success: true,
      isOnline: user.isOnline,
      message: `Rider is now ${user.isOnline ? 'Online' : 'Offline'}`,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/auth/rider-login
// Rider Direct Login using Phone/Login ID and Password set by Admin
const riderLogin = async (req, res) => {
  try {
    const { loginId, phone, identifier: ident, password } = req.body;
    const identifier = (loginId || phone || ident || '').trim();

    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: 'Login ID (Phone) and password are required' });
    }

    const rider = await User.findOne({
      $or: [
        { phone: identifier },
        { email: identifier.toLowerCase() },
      ],
      role: 'rider',
    });

    if (!rider) {
      return res.status(401).json({
        success: false,
        message: 'Rider account not found. Please contact administration for credentials.',
      });
    }

    if (rider.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'This rider account is currently suspended. Please contact operations dispatch.',
      });
    }

    let isMatch = false;
    if (rider.password) {
      isMatch = await bcrypt.compare(password, rider.password);
    }

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid password. Please use the password assigned by your administrator.',
      });
    }

    // Mark rider online on duty upon login
    rider.isOnline = true;
    await rider.save();

    const { token, refreshToken } = await issueSession(rider, req);

    res.json({
      success: true,
      message: 'Rider authenticated successfully without registration',
      token,
      refreshToken,
      user: {
        _id: rider._id,
        name: rider.name,
        phone: rider.phone,
        email: rider.email,
        role: rider.role,
        vehicleNumber: rider.vehicleNumber,
        vehicleType: rider.vehicleType,
        isOnline: rider.isOnline,
        status: rider.status,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  adminLogin,
  riderLogin,
  register,
  customerLogin,
  forgotPassword,
  resetPassword,
  changePassword,
  sendOtp,
  verifyOtp,
  refresh,
  logout,
  sendEmailVerification,
  verifyEmail,
  getMe,
  updateProfile,
  toggleRiderStatus,
};
