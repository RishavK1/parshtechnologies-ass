import nodemailer from "nodemailer";
import { z } from "zod";
import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";

export class EmailDeliveryError extends ApiError {
  uncertain: boolean;
  constructor(uncertain: boolean) {
    super(503, uncertain ? "EMAIL_DELIVERY_UNCERTAIN" : "EMAIL_DELIVERY_FAILED",
      uncertain ? "SMTP acceptance is uncertain; review the sender mailbox before retrying." : "SMTP did not accept the message.");
    this.uncertain = uncertain;
  }
}

export async function sendEmail(config: Config, message: { to: string; subject: string; text: string; messageId: string }) {
  requireValue(config.smtp, 503, "EMAIL_NOT_CONNECTED", "Email delivery is not configured.");
  requireValue(z.email().safeParse(message.to).success && !/[\r\n]/.test(message.subject) &&
    /^[A-Za-z0-9_.@<>-]{1,200}$/.test(message.messageId) &&
    !/\.(example|invalid|test)$/i.test(message.to.split("@")[1]), 422, "EMAIL_RECIPIENT_INVALID", "Use a real verified recipient.");
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: config.smtp.user, pass: config.smtp.password },
    tls: { rejectUnauthorized: true, servername: "smtp.gmail.com", minVersion: "TLSv1.2" },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const result = await transport.sendMail({
      from: { name: "PT Market Assignment", address: config.smtp.user },
      to: message.to, subject: message.subject, text: message.text, messageId: message.messageId,
      disableFileAccess: true, disableUrlAccess: true, signal: AbortSignal.timeout(12000),
    });
    requireValue(result.accepted?.length === 1 && !result.rejected?.length, 503, "EMAIL_DELIVERY_FAILED", "SMTP did not accept the recipient.");
    // SMTP acceptance is not proof of inbox delivery; no delivery receipt is claimed.
    return { messageId: result.messageId, state: "accepted" as const };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const smtp = error as { command?: string; responseCode?: number };
    const beforeData = ["CONN", "AUTH PLAIN", "AUTH LOGIN", "AUTH", "MAIL FROM", "RCPT TO"].includes(smtp.command ?? "");
    const explicitRejection = smtp.responseCode !== undefined && smtp.responseCode >= 400;
    throw new EmailDeliveryError(!(beforeData || explicitRejection));
  } finally { transport.close(); }
}
