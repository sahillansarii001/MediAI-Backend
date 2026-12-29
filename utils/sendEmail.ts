import { Resend } from 'resend';
import dotenv from 'dotenv';
import { maskEmail } from './logSanitizer.js';
import { verboseLog } from './logger.js';

dotenv.config({ quiet: true });

export interface SendEmailOptions {
  email: string;
  subject: string;
  message: string;
  html?: string;
}

const formatSender = (name: string, address: string): string => {
  const needsQuotes = /[",<>()]/.test(name);
  const displayName = needsQuotes ? `"${name.replace(/"/g, '\\"')}"` : name;
  return `${displayName} <${address}>`;
};

const sendEmail = async (options: SendEmailOptions): Promise<void> => {
  const { email, subject, message, html } = options;
  const apiKey = process.env.RESEND_API_KEY?.trim();

  if (!apiKey) {
    const maskedEmail = maskEmail(email);
    verboseLog(`[Email] Resend is not configured. Email to ${maskedEmail} was skipped.`);
    // Full email previews can contain OTPs and password reset links.
    // They are off by default and must never be enabled in shared or production logs.
    if (process.env.LOG_EMAIL_PREVIEW === 'true' && process.env.NODE_ENV !== 'production') {
      console.log('--- EMAIL PREVIEW (LOG_EMAIL_PREVIEW=true) ---');
      console.log(`To: ${maskedEmail}`);
      console.log(`Subject: ${subject}`);
      console.log(`Message: ${message}`);
      if (html) console.log(`HTML: ${html}`);
      console.log('-----------------------------------------------');
    }
    return;
  }

  const fromName = (process.env.EMAIL_FROM_NAME || 'MediAI').trim();
  const fromEmail = (process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev').trim();
  const resend = new Resend(apiKey);

  try {
    const { data, error } = await resend.emails.send({
      from: formatSender(fromName, fromEmail),
      to: email,
      subject,
      text: message,
      ...(html ? { html } : {}),
    });

    if (error) {
      console.error('Failed to send email via Resend:', error);
      throw new Error(error.message || 'Failed to send email via Resend');
    }

    verboseLog('Email sent via Resend: %s', data?.id);
  } catch (error) {
    console.error('Failed to send email via Resend:', error);
    throw error;
  }
};

export default sendEmail;
