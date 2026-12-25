import { Resend } from 'resend';
import dotenv from 'dotenv';

dotenv.config();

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
    if (process.env.NODE_ENV === 'production') {
      console.log(`[Email] Resend is not configured. Email to ${email} was skipped.`);
      return;
    }
    console.log('--- EMAIL MOCK (RESEND_API_KEY not configured) ---');
    console.log(`To: ${email}`);
    console.log(`Subject: ${subject}`);
    console.log(`Message: ${message}`);
    if (html) console.log(`HTML: ${html}`);
    console.log('--------------------------------------------------');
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

    console.log('Email sent via Resend: %s', data?.id);
  } catch (error) {
    console.error('Failed to send email via Resend:', error);
    throw error;
  }
};

export default sendEmail;
