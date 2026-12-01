import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/theme.dart';
import '../../providers/auth_provider.dart';
import '../../widgets/auth_animations.dart';
import '../../widgets/valley_text_field.dart';

/// Lets the customer correct their own name and email. The mobile number is
/// shown but not editable: it identifies the account and is the reset channel.
class EditProfileScreen extends StatefulWidget {
  const EditProfileScreen({super.key});

  @override
  State<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends State<EditProfileScreen> {
  late final TextEditingController _name;
  late final TextEditingController _email;

  final Map<String, String> _errors = {};
  String _banner = '';
  bool _bannerIsError = true;
  bool _submitting = false;
  bool _sendingVerification = false;

  @override
  void initState() {
    super.initState();
    final user = context.read<AuthProvider>().user;
    _name = TextEditingController(text: user?.name ?? '');
    _email = TextEditingController(text: user?.email ?? '');
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();

    final errors = <String, String>{};
    if (_name.text.trim().isEmpty) {
      errors['name'] = 'Enter your full name';
    } else if (_name.text.trim().length < 2) {
      errors['name'] = 'Name looks too short';
    }
    final email = _email.text.trim();
    if (email.isNotEmpty && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)) {
      errors['email'] = 'Enter a valid email address';
    }

    if (errors.isNotEmpty) {
      setState(() {
        _errors
          ..clear()
          ..addAll(errors);
        _banner = '';
      });
      return;
    }

    setState(() {
      _submitting = true;
      _errors.clear();
      _banner = '';
    });

    final result = await context
        .read<AuthProvider>()
        .updateProfile(name: _name.text, email: _email.text);

    if (!mounted) return;
    setState(() {
      _submitting = false;
      _bannerIsError = !result.success;
      _banner = result.success ? '' : result.message;
      _errors
        ..clear()
        ..addAll(result.fieldErrors);
    });

    if (result.success) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(result.message),
          backgroundColor: AppTheme.success,
          behavior: SnackBarBehavior.floating,
        ),
      );
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Scaffold(
      backgroundColor: isDark ? AppTheme.darkBgApp : AppTheme.scaffoldBg,
      appBar: AppBar(title: const Text('Edit Profile')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_banner.isNotEmpty) ...[
              ValleyFormBanner(message: _banner, isError: _bannerIsError),
              const SizedBox(height: 16),
            ],

            ValleyTextField(
              controller: _name,
              label: 'Full name',
              hint: 'Your name',
              icon: Icons.person_outline_rounded,
              errorText: _errors['name'],
              keyboardType: TextInputType.name,
              onChanged: (_) => _clear('name'),
            ).authEntrance(index: 0),
            const SizedBox(height: 14),

            ValleyTextField(
              controller: _email,
              label: 'Email',
              hint: 'you@example.com',
              icon: Icons.mail_outline_rounded,
              errorText: _errors['email'],
              keyboardType: TextInputType.emailAddress,
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _save(),
              onChanged: (_) {
                _clear('email');
                setState(() {});
              },
            ).authEntrance(index: 1),
            if (user?.email.isNotEmpty == true) ...[
              const SizedBox(height: 10),
              _buildEmailVerificationCard(user!.email, user.isEmailVerified, isDark),
            ],
            const SizedBox(height: 18),

            // Read-only identity row
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: isDark ? AppTheme.darkBgDevice : AppTheme.inputBg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                children: [
                  Icon(Icons.phone_iphone_rounded,
                      size: 19,
                      color: isDark ? AppTheme.darkTextSecondary : AppTheme.textMuted),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'MOBILE NUMBER',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 0.7,
                            color: isDark ? AppTheme.darkTextSecondary : AppTheme.textMuted,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          user?.phone.isNotEmpty == true ? '+977 ${user!.phone}' : 'Not set',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            color: isDark ? AppTheme.darkTextPrimary : AppTheme.textMain,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.lock_outline_rounded,
                      size: 16,
                      color: isDark ? AppTheme.darkTextMuted : AppTheme.textSubtle),
                ],
              ),
            ).authEntrance(index: 2),
            const SizedBox(height: 8),
            Text(
              'Your mobile number identifies the account and receives reset codes, so it cannot be changed here. Contact support to move an account to a new number.',
              style: TextStyle(
                  fontSize: 11.5,
                  color: isDark ? AppTheme.darkTextSecondary : AppTheme.textMuted,
                  height: 1.5),
            ),

            const SizedBox(height: 26),
            SizedBox(
              width: double.infinity,
              height: 54,
              child: ElevatedButton(
                onPressed: _submitting ? null : _save,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.accent,
                  foregroundColor: Colors.white,
                  disabledBackgroundColor: AppTheme.accent.withValues(alpha: 0.5),
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                child: _submitting
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.2,
                          valueColor: AlwaysStoppedAnimation(Colors.white),
                        ),
                      )
                    : const Text(
                        'Save changes',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                      ),
              ),
            ).authEntrance(index: 3),
          ],
        ),
      ),
    );
  }

  Widget _buildEmailVerificationCard(String savedEmail, bool isVerified, bool isDark) {
    final hasUnsavedChange = _email.text.trim().toLowerCase() != savedEmail.toLowerCase();

    if (hasUnsavedChange) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: isDark ? AppTheme.darkBgDevice : AppTheme.inputBg,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            Icon(
              Icons.info_outline_rounded,
              size: 16,
              color: isDark ? AppTheme.darkTextSecondary : AppTheme.textMuted,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Save your changes first to verify this email address.',
                style: TextStyle(
                  fontSize: 12,
                  color: isDark ? AppTheme.darkTextSecondary : AppTheme.textMuted,
                ),
              ),
            ),
          ],
        ),
      );
    }

    if (isVerified) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: AppTheme.success.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppTheme.success.withValues(alpha: 0.3)),
        ),
        child: const Row(
          children: [
            Icon(Icons.verified_rounded, size: 17, color: AppTheme.success),
            SizedBox(width: 8),
            Text(
              'Email address verified',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: AppTheme.success,
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppTheme.primaryOrange.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppTheme.primaryOrange.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          const Icon(Icons.mark_email_unread_outlined, size: 18, color: AppTheme.primaryOrange),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Email not verified yet',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: isDark ? AppTheme.darkTextPrimary : AppTheme.textMain,
              ),
            ),
          ),
          TextButton(
            onPressed: _sendingVerification ? null : _startEmailVerification,
            style: TextButton.styleFrom(
              foregroundColor: AppTheme.primaryOrange,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              minimumSize: Size.zero,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: _sendingVerification
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2, color: AppTheme.primaryOrange),
                  )
                : const Text(
                    'Verify now',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                  ),
          ),
        ],
      ),
    );
  }

  Future<void> _startEmailVerification() async {
    FocusScope.of(context).unfocus();
    setState(() => _sendingVerification = true);
    final auth = context.read<AuthProvider>();
    final res = await auth.sendEmailVerification();
    if (!mounted) return;
    setState(() => _sendingVerification = false);

    if (!res.success) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(res.message),
          backgroundColor: AppTheme.alertRed,
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    final verified = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _EmailVerificationSheet(
        email: auth.user?.email ?? _email.text.trim(),
        initialDevOtp: auth.lastDevOtp,
      ),
    );

    if (verified == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Email address verified!'),
          backgroundColor: AppTheme.success,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  void _clear(String field) {
    if (_errors.containsKey(field)) {
      setState(() => _errors.remove(field));
    }
  }
}

class _EmailVerificationSheet extends StatefulWidget {
  final String email;
  final String? initialDevOtp;

  const _EmailVerificationSheet({
    required this.email,
    this.initialDevOtp,
  });

  @override
  State<_EmailVerificationSheet> createState() => _EmailVerificationSheetState();
}

class _EmailVerificationSheetState extends State<_EmailVerificationSheet> {
  late final TextEditingController _otpController;
  bool _submitting = false;
  String? _error;
  int _resendCountdown = 60;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _otpController = TextEditingController(text: widget.initialDevOtp ?? '');
    _startTimer();
  }

  @override
  void dispose() {
    _otpController.dispose();
    _timer?.cancel();
    super.dispose();
  }

  void _startTimer() {
    _timer?.cancel();
    setState(() => _resendCountdown = 60);
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_resendCountdown > 0) {
        setState(() => _resendCountdown--);
      } else {
        timer.cancel();
      }
    });
  }

  Future<void> _resend() async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    final auth = context.read<AuthProvider>();
    final res = await auth.sendEmailVerification();
    if (!mounted) return;
    setState(() => _submitting = false);
    if (res.success) {
      if (auth.lastDevOtp != null && _otpController.text.isEmpty) {
        _otpController.text = auth.lastDevOtp!;
      }
      _startTimer();
    } else {
      setState(() => _error = res.message);
    }
  }

  Future<void> _verify() async {
    final otp = _otpController.text.trim();
    if (otp.length < 6) {
      setState(() => _error = 'Enter the 6-digit verification code.');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    final res = await context.read<AuthProvider>().verifyEmail(otp);
    if (!mounted) return;
    setState(() => _submitting = false);

    if (res.success) {
      Navigator.of(context).pop(true);
    } else {
      setState(() => _error = res.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return Container(
      padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + bottomInset),
      decoration: BoxDecoration(
        color: isDark ? AppTheme.darkSurfaceCard : Colors.white,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        border: Border.all(color: isDark ? AppTheme.darkBorderCard : AppTheme.lightBorderCard),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Verify Your Email',
            style: AppTheme.displayFont(
              fontSize: 18,
              fontWeight: FontWeight.w800,
              color: isDark ? AppTheme.darkTextPrimary : AppTheme.lightTextPrimary,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'Enter the 6-digit code sent to ${widget.email}',
            style: AppTheme.bodyFont(
              fontSize: 13,
              color: isDark ? AppTheme.darkTextSecondary : AppTheme.lightTextSecondary,
            ),
          ),
          const SizedBox(height: 16),
          if (_error != null) ...[
            ValleyFormBanner(message: _error!, isError: true),
            const SizedBox(height: 12),
          ],
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              color: isDark ? AppTheme.darkBgDevice : AppTheme.lightBgDevice,
              borderRadius: BorderRadius.circular(14),
            ),
            child: TextField(
              controller: _otpController,
              keyboardType: TextInputType.number,
              maxLength: 6,
              autofocus: true,
              style: AppTheme.displayFont(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                letterSpacing: 6,
                color: isDark ? AppTheme.darkTextPrimary : AppTheme.lightTextPrimary,
              ),
              decoration: const InputDecoration(
                hintText: '123456',
                counterText: '',
                prefixIcon: Icon(Icons.mark_email_read_outlined, color: AppTheme.primaryOrange, size: 20),
                filled: false,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(vertical: 14),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                _resendCountdown > 0 ? 'Resend in ${_resendCountdown}s' : "Didn't receive it?",
                style: AppTheme.bodyFont(fontSize: 12, color: Colors.grey),
              ),
              TextButton(
                onPressed: (_resendCountdown == 0 && !_submitting) ? _resend : null,
                child: Text(
                  'Resend Code',
                  style: AppTheme.displayFont(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: _resendCountdown == 0 ? AppTheme.primaryOrange : Colors.grey,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          ElevatedButton(
            onPressed: _submitting ? null : _verify,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.primaryOrange,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(vertical: 15),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
              elevation: 0,
            ),
            child: _submitting
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : Text('Verify Email', style: AppTheme.displayFont(fontSize: 14, fontWeight: FontWeight.w800)),
          ),
        ],
      ),
    );
  }
}
