import { passkey } from "@better-auth/passkey";
import type { IncomingRequestCfProperties } from "@cloudflare/workers-types";
import { betterAuth } from "better-auth";
import { bearer, twoFactor } from "better-auth/plugins";
import { withCloudflare } from "better-auth-cloudflare";
import { changeEmailEmail, resetPasswordEmail, sendEmail, verificationEmail } from "./email";
import type { Bindings } from "./env";

const pair = (id?: string, secret?: string) =>
  id && secret ? { clientId: id, clientSecret: secret } : undefined;

/** OAuth providers, each enabled only when its id+secret pair is present, so the
 *  Worker boots with just email/password until the Bootible account's OAuth apps
 *  are wired. */
export function socialProviders(env: Bindings) {
  const google = pair(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  const github = pair(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
  const discord = pair(env.DISCORD_CLIENT_ID, env.DISCORD_CLIENT_SECRET);
  const twitch = pair(env.TWITCH_CLIENT_ID, env.TWITCH_CLIENT_SECRET);
  return {
    ...(google ? { google } : {}),
    ...(github ? { github } : {}),
    ...(discord ? { discord } : {}),
    ...(twitch ? { twitch } : {}),
  };
}

/**
 * Whether a verification link is the one that moves an account to a new email
 * address, read from the link's own token. The token is signed; nothing is
 * trusted from this beyond which words the email uses.
 */
export function isEmailChange(token: string): boolean {
  try {
    const payload = token.split(".")[1] ?? "";
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return typeof (JSON.parse(json) as { updateTo?: unknown }).updateTo === "string";
  } catch {
    return false;
  }
}

/**
 * Dual-mode (runtime + `@better-auth/cli generate`). At runtime we pass the
 * native D1 binding (better-auth's Kysely dialect — no Drizzle); with no env
 * (CLI) it falls back to schema-only generation.
 */
export function createAuth(env?: Bindings, cf?: IncomingRequestCfProperties, baseURL?: string) {
  return betterAuth({
    appName: "bootible",
    baseURL,
    secret: env?.BETTER_AUTH_SECRET,
    ...withCloudflare(
      {
        autoDetectIpAddress: true,
        geolocationTracking: false,
        cf: cf ?? ({} as IncomingRequestCfProperties),
        d1Native: env?.DATABASE,
        kv: env?.KV,
      },
      {
        emailAndPassword: {
          enabled: true,
          // Block sign-in until the email is verified (403 EMAIL_NOT_VERIFIED).
          requireEmailVerification: true,
          // Password reset email (Resend). Only wired at runtime (env present).
          ...(env
            ? {
                sendResetPassword: async ({
                  user,
                  url,
                }: {
                  user: { email: string };
                  url: string;
                }) => {
                  const { subject, html } = resetPasswordEmail(url);
                  await sendEmail(env, user.email, subject, html);
                },
              }
            : {}),
        },
        // Email verification on sign-up (Resend). Verifying clears the account so
        // social sign-in can link to it. Sign-in is NOT blocked on verification yet.
        ...(env
          ? {
              emailVerification: {
                sendOnSignUp: true,
                // Re-send a fresh link whenever an unverified user tries to sign in.
                sendOnSignIn: true,
                sendVerificationEmail: async ({
                  user,
                  url,
                  token,
                }: {
                  user: { email: string };
                  url: string;
                  token: string;
                }) => {
                  const u = new URL(url);
                  // A change of address goes to the new address and lands back on
                  // the account space, which says the address changed. A new
                  // account lands on the /verified page.
                  if (isEmailChange(token)) {
                    u.searchParams.set("callbackURL", "/account?changed=email");
                    const { subject, html } = changeEmailEmail(u.toString());
                    await sendEmail(env, user.email, subject, html);
                    return;
                  }
                  u.searchParams.set("callbackURL", "/verified");
                  const { subject, html } = verificationEmail(u.toString());
                  await sendEmail(env, user.email, subject, html);
                },
              },
            }
          : {}),
        // Changing the address is asked for through /api/account/email/change,
        // which wants proof first. It takes effect when the new address confirms.
        user: { changeEmail: { enabled: true } },
        socialProviders: env ? socialProviders(env) : {},
        // Auto-link a social sign-in to an existing same-email account. All four
        // providers return a verified email, so this is safe (and avoids
        // account_not_linked when the existing account isn't email-verified yet —
        // email verification lands with Resend). trustedProviders linking does not
        // require the existing account to be verified.
        account: {
          accountLinking: {
            enabled: true,
            trustedProviders: ["google", "github", "discord", "twitch"],
          },
        },
        // Bearer plugin: the desktop app stores the session token (from the
        // set-auth-token response header) in safeStorage and sends it as
        // Authorization: Bearer — cleaner than cookies for a native client.
        // twoFactor: optional TOTP (authenticator app) second factor. issuer is
        // what authenticator apps show as the account name (bootible: <email>).
        // passkey: a passkey belongs to PASSKEY_RP_ID (bootible.dev) for good; one
        // made under another name stops working if this changes. Unset (local dev
        // and tests), it is this server's own host. A passkey is only taken from
        // this server's own pages, so one page under bootible.dev cannot use it
        // from another.
        plugins: [
          bearer(),
          twoFactor({ issuer: "bootible" }),
          passkey({
            rpName: "bootible",
            ...(env?.PASSKEY_RP_ID ? { rpID: env.PASSKEY_RP_ID } : {}),
            ...(baseURL ? { origin: baseURL } : {}),
          }),
        ],
        // The desktop social-sign-in redirect target (custom protocol) must be trusted.
        trustedOrigins: ["bootible://"],
      },
    ),
  });
}

/** Consumed by `@better-auth/cli generate` to emit the better-auth tables. */
export const auth = createAuth();
