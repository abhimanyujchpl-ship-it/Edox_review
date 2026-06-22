const nodemailer = require('nodemailer');
require('dotenv').config();

const isEmailConfigured = Boolean(
  process.env.EMAIL_HOST && process.env.EMAIL_PORT && process.env.EMAIL_USER && process.env.EMAIL_PASSWORD
);

const transporter = isEmailConfigured
  ? nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port: process.env.EMAIL_PORT,
      secure: false,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASSWORD,
      },
    })
  : null;

const sendOTPEmail = async (email, otp, name) => {
  if (!isEmailConfigured || process.env.EMAIL_DEBUG === 'true') {
    console.log(`[OTP] ${email}: ${otp}`);
    return true;
  }

  const mailOptions = {
    from: `"GST Reconciliation Tool" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: 'Password Reset OTP - GST Reconciliation Tool',
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #1976d2; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0; }
          .content { background: #f9f9f9; padding: 30px; border-radius: 0 0 8px 8px; }
          .otp-box { background: #1976d2; color: white; font-size: 32px; letter-spacing: 8px; padding: 15px 30px; text-align: center; border-radius: 8px; margin: 20px 0; }
          .footer { text-align: center; margin-top: 20px; color: #666; font-size: 12px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>🔐 Password Reset</h1>
          </div>
          <div class="content">
            <p>Hello ${name || 'User'},</p>
            <p>We received a request to reset your password. Use the OTP below to proceed:</p>
            <div class="otp-box">${otp}</div>
            <p><strong>This OTP is valid for 10 minutes.</strong></p>
            <p>If you didn't request this password reset, please ignore this email or contact support if you have concerns.</p>
            <div class="footer">
              <p>© 2024 GST Reconciliation Tool. All rights reserved.</p>
              <p>This is an automated message, please do not reply.</p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    return true;
  } catch (error) {
    console.error('Email sending error:', error);
    console.log(`[OTP] ${email}: ${otp}`);
    return false;
  }
};

const sendWelcomeEmail = async (email, name) => {
  if (!isEmailConfigured || process.env.EMAIL_DEBUG === 'true') {
    console.log(`[WELCOME] ${email}`);
    return true;
  }

  const mailOptions = {
    from: `"GST Reconciliation Tool" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: 'Welcome to GST Reconciliation Tool!',
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #1976d2; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0; }
          .content { background: #f9f9f9; padding: 30px; border-radius: 0 0 8px 8px; }
          .feature { padding: 10px 0; border-bottom: 1px solid #eee; }
          .footer { text-align: center; margin-top: 20px; color: #666; font-size: 12px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>🎉 Welcome Aboard!</h1>
          </div>
          <div class="content">
            <p>Hello ${name || 'User'},</p>
            <p>Welcome to the GST Reconciliation Tool! We're excited to have you on board.</p>
            <p>With our tool, you can:</p>
            <div class="feature">✅ Reconcile GSTR-1 with your sales data</div>
            <div class="feature">✅ Match GSTR-2B with your purchase records</div>
            <div class="feature">✅ Verify GSTR-3B filings</div>
            <div class="feature">✅ Generate comprehensive reports</div>
            <p style="margin-top: 20px;">Get started by adding your first client!</p>
            <div class="footer">
              <p>© 2024 GST Reconciliation Tool. All rights reserved.</p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    return true;
  } catch (error) {
    console.error('Email sending error:', error);
    console.log(`[WELCOME] ${email}`);
    return false;
  }
};

module.exports = { sendOTPEmail, sendWelcomeEmail };
