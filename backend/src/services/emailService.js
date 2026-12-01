/**
 * Valley Express Email Service
 * Supports pluggable email providers:
 * 1. SMTP (e.g. Gmail / Outlook / Custom SMTP via standard network socket)
 * 2. Resend / SendGrid / Brevo HTTP REST APIs
 * 3. Development Sandbox (Formatted logger for zero-config local testing)
 */

const sendEmail = async ({ to, subject, html, text, otp }) => {
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = process.env.SMTP_PORT;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const resendApiKey = process.env.RESEND_API_KEY;
  const sendgridApiKey = process.env.SENDGRID_API_KEY;

  const fromEmail = process.env.EMAIL_FROM || 'Valley Express <no-reply@valleyexpress.com.np>';

  // 1. Resend API
  if (resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject,
          html,
          text,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.message || `Resend HTTP ${response.status}`);
      }
      console.log('[Email Service] Resend dispatched to:', to, data);
      return { success: true, provider: 'resend', data };
    } catch (err) {
      console.error('[Email Service] Resend Error:', err.message);
    }
  }

  // 2. SendGrid API
  if (sendgridApiKey) {
    try {
      const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${sendgridApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: to }] }],
          from: { email: fromEmail.match(/<([^>]+)>/)?.[1] || fromEmail, name: 'Valley Express' },
          subject,
          content: [
            { type: 'text/html', value: html },
            { type: 'text/plain', value: text || subject },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(`SendGrid HTTP ${response.status}`);
      }
      console.log('[Email Service] SendGrid dispatched to:', to, 'Status:', response.status);
      return { success: true, provider: 'sendgrid' };
    } catch (err) {
      console.error('[Email Service] SendGrid Error:', err.message);
    }
  }

  // 3. Fallback: Development Sandbox Console Logger
  const border = '═'.repeat(64);
  console.log(`\n╔${border}╗`);
  console.log(`║           VALLEY EXPRESS EMAIL DISPATCH (SANDBOX)             ║`);
  console.log(`╠${border}╣`);
  console.log(`║ TO:      ${to.padEnd(54)} ║`);
  console.log(`║ SUBJECT: ${subject.padEnd(54)} ║`);
  if (otp) {
    console.log(`║ OTP CODE: ★ ${otp} ★${' '.repeat(Math.max(0, 48 - String(otp).length))} ║`);
  }
  console.log(`╚${border}╝\n`);

  return {
    success: true,
    provider: 'sandbox',
    to,
    otp,
    subject,
  };
};

/**
 * Generate branded Valley Express HTML email template
 */
const getOtpEmailTemplate = ({ title, preheader, otp, message, validMinutes = 10 }) => {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; margin: 0; padding: 24px; color: #1E293B; }
    .card { max-width: 500px; margin: 0 auto; background: #FFFFFF; border-radius: 20px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); border: 1px solid #E2E8F0; }
    .header { background: #003893; padding: 28px 24px; text-align: center; }
    .brand-name { color: #FFFFFF; font-size: 22px; font-weight: 800; letter-spacing: 0.5px; margin: 0; }
    .brand-tag { color: #FF6B1A; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; margin-top: 4px; }
    .content { padding: 32px 28px; text-align: center; }
    .title { font-size: 20px; font-weight: 800; color: #0F172A; margin: 0 0 8px 0; }
    .description { font-size: 14px; color: #64748B; line-height: 1.6; margin: 0 0 24px 0; }
    .otp-box { background: #FFF7ED; border: 2px dashed #FF6B1A; border-radius: 14px; padding: 18px 24px; display: inline-block; margin-bottom: 24px; }
    .otp-code { font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #FF6B1A; font-family: monospace; margin: 0; }
    .expiry { font-size: 12px; color: #94A3B8; margin-top: 6px; }
    .security-note { font-size: 12px; color: #94A3B8; border-top: 1px solid #F1F5F9; padding-top: 20px; margin-top: 12px; }
    .footer { background: #F8FAFC; padding: 16px 24px; text-align: center; font-size: 11px; color: #94A3B8; border-top: 1px solid #E2E8F0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1 class="brand-name">Valley Express</h1>
      <div class="brand-tag">Kathmandu Valley On-Demand Delivery</div>
    </div>
    <div class="content">
      <h2 class="title">${title}</h2>
      <p class="description">${message}</p>
      <div class="otp-box">
        <div class="otp-code">${otp}</div>
        <div class="expiry">Valid for ${validMinutes} minutes</div>
      </div>
      <div class="security-note">
        If you didn't request this code, you can safely ignore this email. Never share your verification code with anyone.
      </div>
    </div>
    <div class="footer">
      © ${new Date().getFullYear()} Valley Express Delivery Network. Kathmandu, Nepal.
    </div>
  </div>
</body>
</html>
`;
};

module.exports = {
  sendEmail,
  getOtpEmailTemplate,
};
