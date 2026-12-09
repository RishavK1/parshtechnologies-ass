// Pure signup email policy. The browser form imports this module too, so it must
// stay free of Node built-ins, provider credentials and zod.

const TOO_LONG = "This email address is too long. Use an address with at most 254 characters.";
const MALFORMED = "Enter a complete email address, for example name@company.com.";
const PLACEHOLDER = "Use your real work email or a Gmail address. Test, demo and placeholder addresses are not accepted.";
const DISPOSABLE = "Temporary or disposable email addresses are not accepted. Use your work email or Gmail.";

// RFC 2606 / RFC 6761 names, plus obvious form placeholders.
const RESERVED_DOMAINS = [
  "example.com", "example.net", "example.org",
  "test.com", "test.net", "test.org",
  "invalid.com", "localhost.com", "local.com",
  "company.com", "mycompany.com", "yourcompany.com",
  "domain.com", "mydomain.com", "yourdomain.com",
];
const RESERVED_TLDS = ["example", "invalid", "localhost", "local", "test", "internal"];

// Known throwaway inbox providers. Subdomains are blocked with their parent.
const DISPOSABLE_DOMAINS = [
  "1secmail.com", "1secmail.net", "1secmail.org",
  "10minutemail.com", "10minutemail.net", "20minutemail.com",
  "33mail.com", "burnermail.io", "discard.email", "discardmail.com",
  "dispostable.com", "dropmail.me", "emailondeck.com", "fakeinbox.com",
  "getairmail.com", "getnada.com", "guerrillamail.biz", "guerrillamail.com",
  "guerrillamail.de", "guerrillamail.info", "guerrillamail.net", "guerrillamail.org",
  "harakirimail.com", "inboxkitten.com", "jetable.org", "luxusmail.org",
  "mail.tm", "mailcatch.com", "maildrop.cc", "mailinator.com", "mailinator.net",
  "mailinator2.com", "mailnesia.com", "mailsac.com", "mintemail.com", "mohmal.com",
  "moakt.com", "mytemp.email", "mytrashmail.com", "nada.email", "sharklasers.com",
  "spam4.me", "spamgourmet.com", "temp-mail.io", "temp-mail.org", "tempail.com",
  "tempinbox.com", "tempmail.com", "tempmail.net", "tempmail.plus", "tempr.email",
  "throwawaymail.com", "trashmail.com", "trashmail.net", "yopmail.com",
  "yopmail.fr", "yopmail.net",
];

const PLACEHOLDER_LOCAL = /^(?:test|tests|testing|test\d+|fake|fake\d+|faker|sample|example|demo|dummy|asdf|asdfgh|qwerty|abc|abc\d+|noreply|no-reply|donotreply|placeholder)$/;
const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/;

function belongsTo(domain: string, blocked: string[]) {
  return blocked.some(value => domain === value || domain.endsWith(`.${value}`));
}

function normaliseDomain(domain: string) {
  try {
    // Converts internationalised domains to their ASCII form and rejects hosts.
    const host = new URL(`http://${domain}`).hostname;
    return host === domain || host.includes("xn--") ? host : "";
  } catch {
    return "";
  }
}

/**
 * Returns a user-facing reason the address cannot be used for signup, or null
 * when it is acceptable. Login and recovery stay permissive so existing demo
 * accounts and previously created users can still reach their workspace.
 */
export function emailAddressProblem(value: string): string | null {
  const input = value.trim();
  if (!input) return MALFORMED;
  if (input.length > 254) return TOO_LONG;
  const email = input.toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at !== email.indexOf("@")) return MALFORMED;
  const local = email.slice(0, at), rawDomain = email.slice(at + 1);
  if (!local || local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..") || !LOCAL_PART.test(local)) return MALFORMED;
  const domain = normaliseDomain(rawDomain);
  if (!domain || domain.length > 253) return MALFORMED;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every(label => DOMAIN_LABEL.test(label))) return MALFORMED;
  const topLevel = labels.at(-1) ?? "";
  if (!TOP_LEVEL.test(topLevel)) return MALFORMED;
  if (RESERVED_TLDS.includes(topLevel) || belongsTo(domain, RESERVED_DOMAINS)) return PLACEHOLDER;
  if (belongsTo(domain, DISPOSABLE_DOMAINS)) return DISPOSABLE;
  // Gmail ignores dots and plus tags, so test+1@gmail.com is still a test inbox.
  const localKey = local.split("+")[0].replaceAll(".", "");
  if (PLACEHOLDER_LOCAL.test(localKey)) return PLACEHOLDER;
  return null;
}
