import nodemailer from 'nodemailer';
import { cleanEnvValue } from './securityCore.js';

export type EmailEventType =
  | 'registration_verification'
  | 'registration_received'
  | 'registration_approved'
  | 'registration_rejected'
  | 'cancellation_received'
  | 'cancellation_approved'
  | 'cancellation_rejected'
  | 'password_reset'
  | 'concern_submitted';

export type ProviderDeliveryState =
  | 'accepted'
  | 'delivered'
  | 'bounced'
  | 'delivery_delayed'
  | 'complained'
  | 'queued_preview'
  | 'failed';

export interface ResendDomainDiagnostic {
  checked: boolean;
  apiKeyValid: boolean;
  keyScope?: 'full_access' | 'sending_only' | 'unknown';
  senderDomain: string;
  isSandboxSender: boolean;
  domainFoundInResend: boolean;
  domainStatus: string | null;
  verifiedDomains: string[];
  error?: string;
}

export interface EmailServiceStatus {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'preview';
  fromConfigured: boolean;
  fromAddress: string;
  fromDomain: string;
  isSandboxSender: boolean;
  adminNotificationConfigured: boolean;
  hasFormattingIssues: boolean;
  resendDomainCheck?: ResendDomainDiagnostic;
}

export interface SendEmailInput {
  to: string;
  eventType: EmailEventType;
  data: Record<string, string>;
}

export interface SendEmailResult {
  ok: boolean;
  provider: 'resend' | 'smtp' | 'preview';
  deliveryStatus: 'sent' | 'queued_preview' | 'failed';
  providerStatus: ProviderDeliveryState;
  messageId?: string;
  subject: string;
  detail?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractSenderEmailAndDomain(fromRaw: string): { email: string; domain: string } {
  const angleMatch = fromRaw.match(/<([^>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : fromRaw).trim().toLowerCase();
  const atIdx = candidate.lastIndexOf('@');
  const domain = atIdx >= 0 ? candidate.slice(atIdx + 1).trim() : '';
  return { email: candidate, domain };
}

function getEmailProviderConfig(): {
  provider: 'resend' | 'smtp' | 'preview';
  from: string;
  fromAddress: string;
  fromDomain: string;
  fromConfigured: boolean;
  resendKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  adminNotificationConfigured: boolean;
  hasFormattingIssues: boolean;
} {
  const rawFrom = process.env.EMAIL_FROM || '';
  const cleanedFrom = cleanEnvValue(rawFrom);
  const from = cleanedFrom || 'AIC RAISE Portal <noreply@aicraise.org>';
  const { email: fromAddress, domain: fromDomain } = extractSenderEmailAndDomain(from);

  const rawResend = process.env.RESEND_API_KEY || '';
  const resendKey = cleanEnvValue(rawResend);

  const rawSmtpHost = process.env.SMTP_HOST || '';
  const smtpHost = cleanEnvValue(rawSmtpHost);
  const smtpPort = Number(cleanEnvValue(process.env.SMTP_PORT)) || 587;
  const smtpUser = cleanEnvValue(process.env.SMTP_USER);
  const smtpPass = cleanEnvValue(process.env.SMTP_PASS);
  const adminNotif = cleanEnvValue(process.env.ADMIN_NOTIFICATION_EMAIL);

  const hasFormattingIssues =
    (Boolean(rawFrom) && rawFrom.trim() !== cleanedFrom) ||
    (Boolean(rawResend) && rawResend.trim() !== resendKey) ||
    (Boolean(rawSmtpHost) && rawSmtpHost.trim() !== smtpHost);

  const base = {
    from,
    fromAddress,
    fromDomain,
    fromConfigured: Boolean(cleanedFrom),
    resendKey,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    adminNotificationConfigured: Boolean(adminNotif && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminNotif)),
    hasFormattingIssues,
  };

  if (resendKey) {
    return { provider: 'resend', ...base };
  }
  if (smtpHost && smtpUser && smtpPass) {
    return { provider: 'smtp', ...base };
  }
  return { provider: 'preview', ...base };
}

export async function getEmailServiceStatus(options?: {
  probeDomain?: boolean;
}): Promise<EmailServiceStatus> {
  const cfg = getEmailProviderConfig();
  const isSandboxSender = cfg.fromDomain === 'resend.dev';

  const status: EmailServiceStatus = {
    configured: cfg.provider !== 'preview',
    provider: cfg.provider,
    fromConfigured: cfg.fromConfigured,
    fromAddress: cfg.fromAddress,
    fromDomain: cfg.fromDomain,
    isSandboxSender,
    adminNotificationConfigured: cfg.adminNotificationConfigured,
    hasFormattingIssues: cfg.hasFormattingIssues,
  };

  if (options?.probeDomain && cfg.provider === 'resend') {
    try {
      const domainRes = await fetch('https://api.resend.com/domains', {
        headers: {
          Authorization: `Bearer ${cfg.resendKey}`,
        },
      });
      const rawText = await domainRes.text().catch(() => '');
      if (!domainRes.ok) {
        let errMsg = `Resend returned ${domainRes.status}`;
        let errName = '';
        try {
          const parsed = JSON.parse(rawText) as { message?: string; name?: string };
          errName = parsed.name || '';
          if (parsed.message) errMsg = `${domainRes.status} (${errName || 'error'}): ${parsed.message}`;
        } catch {
          if (rawText) errMsg = `${domainRes.status}: ${rawText.slice(0, 200)}`;
        }
        const isSendOnlyKey =
          errName === 'restricted_api_key' ||
          errMsg.toLowerCase().includes('restricted to only send emails');
        status.resendDomainCheck = {
          checked: true,
          apiKeyValid: isSendOnlyKey || (domainRes.status !== 401 && domainRes.status !== 400),
          keyScope: isSendOnlyKey ? 'sending_only' : 'unknown',
          senderDomain: cfg.fromDomain,
          isSandboxSender,
          domainFoundInResend: false,
          domainStatus: null,
          verifiedDomains: [],
          error: errMsg,
        };
      } else {
        const parsed = (JSON.parse(rawText || '{}') as {
          data?: Array<{ name?: string; status?: string }>;
        });
        const domains = Array.isArray(parsed.data) ? parsed.data : [];
        const matched = domains.find(
          (d) => typeof d.name === 'string' && d.name.toLowerCase() === cfg.fromDomain
        );
        const verifiedDomains = domains
          .filter((d) => d.status === 'verified' && typeof d.name === 'string')
          .map((d) => String(d.name));
        status.resendDomainCheck = {
          checked: true,
          apiKeyValid: true,
          keyScope: 'full_access',
          senderDomain: cfg.fromDomain,
          isSandboxSender,
          domainFoundInResend: Boolean(matched),
          domainStatus: matched?.status ? String(matched.status) : null,
          verifiedDomains,
        };
      }
    } catch (err) {
      status.resendDomainCheck = {
        checked: true,
        apiKeyValid: false,
        senderDomain: cfg.fromDomain,
        isSandboxSender,
        domainFoundInResend: false,
        domainStatus: null,
        verifiedDomains: [],
        error: err instanceof Error ? err.message : 'Unable to reach Resend domains endpoint.',
      };
    }
  }

  return status;
}

export async function getResendMessageDeliveryStatus(messageId: string): Promise<{
  ok: boolean;
  messageId: string;
  providerStatus: ProviderDeliveryState;
  lastEvent?: string;
  error?: string;
}> {
  const cleanId = messageId.trim();
  const cfg = getEmailProviderConfig();
  if (!cleanId || cfg.provider !== 'resend') {
    return {
      ok: false,
      messageId: cleanId,
      providerStatus: 'failed',
      error: 'Resend is not active or messageId is missing.',
    };
  }
  try {
    const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(cleanId)}`, {
      headers: {
        Authorization: `Bearer ${cfg.resendKey}`,
      },
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      return {
        ok: false,
        messageId: cleanId,
        providerStatus: 'failed',
        error: `Resend status lookup returned ${res.status}`,
      };
    }
    const parsed = JSON.parse(text || '{}') as { last_event?: string };
    const lastEvent = (parsed.last_event || 'accepted').toLowerCase();
    let providerStatus: ProviderDeliveryState = 'accepted';
    if (lastEvent === 'delivered') providerStatus = 'delivered';
    else if (lastEvent === 'bounced') providerStatus = 'bounced';
    else if (lastEvent === 'delivery_delayed') providerStatus = 'delivery_delayed';
    else if (lastEvent === 'complained') providerStatus = 'complained';
    else if (lastEvent === 'failed') providerStatus = 'failed';
    return {
      ok: true,
      messageId: cleanId,
      providerStatus,
      lastEvent,
    };
  } catch (err) {
    return {
      ok: false,
      messageId: cleanId,
      providerStatus: 'failed',
      error: err instanceof Error ? err.message : 'Resend status lookup failed.',
    };
  }
}

function renderEmailContent(
  eventType: EmailEventType,
  data: Record<string, string>
): { subject: string; text: string; html: string } {
  const company = data.companyName || 'Startup Team';
  const contact = data.contactName || 'Member';
  const reqId = data.requestId || '';
  const bookingId = data.bookingId || '';
  const facility = data.facilityName || 'Campus Space';
  const slot = data.bookingSlot || '';
  const reason = data.reason || '';
  const note = data.note || '';
  const code = data.code || '';

  let subject = 'AIC RAISE Facility Booking Portal Notification';
  let heading = 'AIC RAISE Notification';
  let paragraphs: string[] = [];

  switch (eventType) {
    case 'registration_verification':
      subject = 'AIC RAISE – Email Verification OTP (Expires in 5 Minutes)';
      heading = 'Verify Your Registration Email';
      paragraphs = [
        `Hello ${contact},`,
        `A tenant access registration request was initiated for ${company} on the AIC RAISE Campus Facility Booking Portal.`,
        'Use the 6-digit verification code below to confirm your official email address. This code is valid for 5 minutes and can only be used once.',
        'If you did not initiate this request, you can safely ignore this message and never share verification codes with anyone.',
      ];
      break;
    case 'registration_received':
      subject = `AIC RAISE – Registration Request Received (${reqId})`;
      heading = 'Registration Request Received';
      paragraphs = [
        `Hello ${contact},`,
        `Your registration request (${reqId}) for ${company} has been received and is currently Pending Approval.`,
        'An AIC RAISE administrator will review your details shortly. You will receive an email once your account is approved.',
      ];
      break;
    case 'registration_approved':
      subject = 'AIC RAISE – Your Tenant Account Has Been Approved';
      heading = 'Tenant Account Approved';
      paragraphs = [
        `Hello ${contact},`,
        `Great news! Your registration request (${reqId}) for ${company} has been approved by AIC RAISE administration.`,
        'You can now sign in with your official company email and password to book AIC RAISE campus spaces.',
        ...(note ? [`Administrator Note: ${note}`] : []),
      ];
      break;
    case 'registration_rejected':
      subject = 'AIC RAISE – Tenant Registration Request Update';
      heading = 'Registration Request Not Approved';
      paragraphs = [
        `Hello ${contact},`,
        `Your tenant registration request (${reqId}) for ${company} was not approved at this time.`,
        ...(note ? [`Administrator Note: ${note}`] : []),
        'Please contact AIC RAISE administration if you need clarification or wish to reapply.',
      ];
      break;
    case 'cancellation_received':
      subject = `AIC RAISE – Cancellation Request Received (${bookingId})`;
      heading = 'Cancellation Request Submitted';
      paragraphs = [
        `Hello ${contact},`,
        `Your cancellation request (${reqId}) for ${facility} (${bookingId}, ${slot}) has been sent to the administrator.`,
        `Reason submitted: ${reason}`,
        'Your booking remains active until an administrator approves your request.',
      ];
      break;
    case 'cancellation_approved':
      subject = `AIC RAISE – Booking Cancellation Approved (${bookingId})`;
      heading = 'Booking Cancellation Approved';
      paragraphs = [
        `Hello ${contact},`,
        `Your cancellation request (${reqId}) for ${facility} (${bookingId}, ${slot}) has been approved.`,
        'Your booking status is now Cancelled and the time slot has been released.',
        ...(note ? [`Administrator Note: ${note}`] : []),
      ];
      break;
    case 'cancellation_rejected':
      subject = `AIC RAISE – Booking Cancellation Request Rejected (${bookingId})`;
      heading = 'Cancellation Request Rejected';
      paragraphs = [
        `Hello ${contact},`,
        `Your cancellation request (${reqId}) for ${facility} (${bookingId}, ${slot}) was rejected by administration.`,
        'Your original booking remains Confirmed.',
        ...(note ? [`Administrator Note: ${note}`] : []),
      ];
      break;
    case 'password_reset':
      subject = 'AIC RAISE – Password Reset Verification Code';
      heading = 'Reset Your Password';
      paragraphs = [
        `Hello ${contact},`,
        `Use this 6-digit verification code to reset your AIC RAISE password: ${code}`,
        'This code expires in 15 minutes. If you did not request a reset, ignore this email.',
      ];
      break;
    case 'concern_submitted':
      subject = `AIC RAISE – New Concern Ticket (${reqId}) · ${data.category || 'General'}`;
      heading = 'New Startup Concern Ticket';
      paragraphs = [
        `A new concern ticket (${reqId}) has been raised by ${company} (${data.senderEmail || 'unknown email'}).`,
        `Related to: ${data.category || 'Other / General'}`,
        `Message: ${reason}`,
        'You can review and close this ticket from the AIC RAISE Admin Dashboard.',
      ];
      break;
  }

  const otpTextLine =
    eventType === 'registration_verification' && code
      ? `\n\nVerification Code: ${code}\nExpires in: 5 minutes`
      : '';
  const text = `${heading}\n\n${paragraphs.join('\n\n')}${otpTextLine}\n\n— AIC RAISE Operations`;

  const otpBoxHtml =
    eventType === 'registration_verification' && code
      ? `<div style="margin:18px 0;padding:18px;border-radius:10px;background:#f1f5f9;border:1px solid #cbd5e1;text-align:center;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569;margin-bottom:6px;">One-Time Email Verification Code</div>
          <div style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:0.25em;color:#0f172a;">${escapeHtml(code)}</div>
          <div style="font-size:12px;color:#b45309;font-weight:600;margin-top:8px;">Valid for 5 minutes · Single-use only</div>
        </div>`
      : '';

  const htmlBody = paragraphs
    .map((p) => `<p style="margin:0 0 12px;line-height:1.55;color:#334155;font-size:14px;">${escapeHtml(p)}</p>`)
    .join('');

  const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;padding:18px 24px;color:#ffffff;font-weight:700;font-size:16px;">
        AIC RAISE · Campus Facility Operations
      </div>
      <div style="padding:24px;">
        <h2 style="margin:0 0 14px;color:#0f172a;font-size:18px;">${escapeHtml(heading)}</h2>
        ${htmlBody}
        ${otpBoxHtml}
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
        <p style="margin:0;color:#64748b;font-size:12px;">AIC RAISE · Rathinam Campus, Coimbatore</p>
      </div>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

function parseResendError(status: number, rawBody: string, senderDomain: string): string {
  let providerName = '';
  let providerMessage = rawBody.slice(0, 360).trim();
  try {
    const parsed = JSON.parse(rawBody) as { name?: string; message?: string };
    if (parsed.name) providerName = parsed.name;
    if (parsed.message) providerMessage = parsed.message;
  } catch {
    // keep raw excerpt
  }

  const lower = providerMessage.toLowerCase();
  if (status === 401 || lower.includes('api key is invalid') || lower.includes('unauthorized')) {
    return 'Mail provider rejected the configured RESEND_API_KEY (401). Verify the key in server Secrets / Environment Variables.';
  }
  if (status === 403 && (lower.includes('testing emails') || lower.includes('your own email'))) {
    return `Resend sandbox restriction: sender (${senderDomain || 'onboarding@resend.dev'}) can only send to your Resend account owner email. Verify a custom sender domain in Resend and set EMAIL_FROM to that domain.`;
  }
  if (status === 403 && lower.includes('domain is not verified')) {
    return `Resend rejected sender domain "${senderDomain || 'unknown'}" because it is not verified in Resend. Verify the domain DNS records in Resend or update EMAIL_FROM.`;
  }
  return `Resend API ${status}${providerName ? ` (${providerName})` : ''}: ${providerMessage || 'Request rejected'}`;
}

export async function sendTransactionalEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const cfg = getEmailProviderConfig();
  const { subject, text, html } = renderEmailContent(input.eventType, input.data);
  const recipient = input.to.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return {
      ok: false,
      provider: cfg.provider,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      subject,
      detail: 'Invalid recipient email address.',
    };
  }

  if (cfg.provider !== 'preview' && (!cfg.fromAddress || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.fromAddress))) {
    console.error(`[email] invalid EMAIL_FROM sender format for event=${input.eventType}`);
    return {
      ok: false,
      provider: cfg.provider,
      deliveryStatus: 'failed',
      providerStatus: 'failed',
      subject,
      detail: 'Server EMAIL_FROM address is malformed. Use "Display Name <sender@verified-domain>".',
    };
  }

  if (cfg.provider === 'resend') {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.from,
          to: [recipient],
          subject,
          text,
          html,
        }),
      });
      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const detail = parseResendError(response.status, errText, cfg.fromDomain);
        console.error(
          `[email] resend rejected event=${input.eventType} status=${response.status} senderDomain=${cfg.fromDomain} reason=${detail}`
        );
        return {
          ok: false,
          provider: 'resend',
          deliveryStatus: 'failed',
          providerStatus: 'failed',
          subject,
          detail,
        };
      }
      const resJson = (await response.json().catch(() => ({}))) as { id?: string };
      const messageId =
        typeof resJson.id === 'string' && resJson.id.trim() ? resJson.id.trim() : undefined;
      console.info(
        `[email] resend accepted event=${input.eventType} messageId=${messageId ?? 'unknown'} senderDomain=${cfg.fromDomain}`
      );
      return {
        ok: true,
        provider: 'resend',
        deliveryStatus: 'sent',
        providerStatus: 'accepted',
        messageId,
        subject,
        detail: `Accepted by Resend (ID: ${messageId ?? 'accepted'}, providerStatus: accepted) from ${cfg.fromAddress} to ${recipient}. Check spam/quarantine if not received in 60s.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resend request failed';
      console.error(`[email] resend network error event=${input.eventType}: ${msg}`);
      return {
        ok: false,
        provider: 'resend',
        deliveryStatus: 'failed',
        providerStatus: 'failed',
        subject,
        detail: msg,
      };
    }
  }

  if (cfg.provider === 'smtp') {
    try {
      const transporter = nodemailer.createTransport({
        host: cfg.smtpHost,
        port: cfg.smtpPort,
        secure: cfg.smtpPort === 465,
        auth: {
          user: cfg.smtpUser,
          pass: cfg.smtpPass,
        },
      });
      const info = await transporter.sendMail({
        from: cfg.from,
        to: recipient,
        subject,
        text,
        html,
      });
      console.info(`[email] smtp accepted event=${input.eventType} messageId=${info.messageId || 'ok'}`);
      return {
        ok: true,
        provider: 'smtp',
        deliveryStatus: 'sent',
        providerStatus: 'accepted',
        messageId: info.messageId || undefined,
        subject,
        detail: `Accepted via SMTP (${cfg.fromAddress}) for delivery to ${recipient}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
      console.error(`[email] smtp error event=${input.eventType}: ${msg}`);
      return {
        ok: false,
        provider: 'smtp',
        deliveryStatus: 'failed',
        providerStatus: 'failed',
        subject,
        detail: msg,
      };
    }
  }

  // Preview mode when RESEND_API_KEY and SMTP_* are not yet configured in environment
  return {
    ok: true,
    provider: 'preview',
    deliveryStatus: 'queued_preview',
    providerStatus: 'queued_preview',
    subject,
    detail: `Email queued in preview mode for ${recipient} (configure RESEND_API_KEY or SMTP_* in Environment Variables for live inbox delivery).`,
  };
}
