import crypto from 'crypto';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export function createEmailVerificationToken(): { token: string; tokenHash: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  return { token, tokenHash, expiresAt: Date.now() + EMAIL_VERIFICATION_TTL_MS };
}

export function hashEmailVerificationToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Provider-neutral email delivery using Resend's HTTPS API. No SDK or paid dependency
 * is required. Missing configuration fails closed and never exposes the raw token.
 */
export async function sendVerificationEmail(email: string, token: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const baseUrl = process.env.APP_BASE_URL;
  if (!apiKey || !from || !baseUrl) return false;

  let origin: string;
  try {
    const parsed = new URL(baseUrl);
    if (!['https:', 'http:'].includes(parsed.protocol) || (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:')) return false;
    origin = parsed.origin;
  } catch {
    return false;
  }

  const verificationUrl = new URL('/', origin);
  verificationUrl.searchParams.set('verifyEmail', token);

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: 'Verify your Gaming Hub email',
        html: `<p>Welcome to Gaming Hub.</p><p>Confirm your email address by opening the link below. This link expires in 24 hours and can only be used once.</p><p><a href="${verificationUrl.toString()}">Verify email address</a></p><p>If you did not create this account, you can ignore this message.</p>`,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
