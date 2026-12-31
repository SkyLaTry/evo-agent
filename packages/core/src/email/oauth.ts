import { Effect } from "effect"
import { EmailError } from "../email.js"

/**
 * Which OAuth flow an account uses: Microsoft's device code flow (personal and
 * work accounts through /common) or Google's installed-app flow (authorization
 * code + PKCE + a loopback redirect — Google's token endpoint does not accept a
 * device grant). The account's provider picks the flow; `generic` defaults to
 * Microsoft.
 */
export type OAuthFlow = "microsoft" | "google"

export const flowOf = (provider: string | undefined): OAuthFlow => (provider === "gmail" ? "google" : "microsoft")

const MICROSOFT_DEVICE_CODE_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/devicecode"
const MICROSOFT_TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token"
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"

export interface DeviceCode {
  readonly deviceCode: string
  readonly userCode: string
  readonly verificationUri: string
  readonly expiresIn: number
  readonly interval: number
}

export interface OAuthTokens {
  readonly accessToken: string
  readonly refreshToken: string | undefined
  readonly expiresAt: number
}

const post = (url: string, body: Record<string, string>): Effect.Effect<Record<string, unknown>, EmailError> =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body),
      })
      const text = await response.text()
      let parsed: Record<string, unknown> = {}
      try {
        const json: unknown = JSON.parse(text)
        if (json && typeof json === "object" && !Array.isArray(json)) parsed = json as Record<string, unknown>
      } catch {
        parsed = {}
      }
      return { ok: response.ok, parsed, text }
    },
    catch: (error) => new EmailError({ reason: error instanceof Error ? error.message : String(error) }),
  }).pipe(
    Effect.filterOrFail(
      (result) => result.ok,
      (result) => {
        const code = typeof result.parsed.error === "string" ? result.parsed.error : `HTTP ${result.text.slice(0, 120)}`
        const description = typeof result.parsed.error_description === "string" ? `: ${result.parsed.error_description}` : ""
        return new EmailError({ reason: `${code}${description}` })
      },
    ),
    Effect.map((result) => result.parsed),
  )

/** Ask Microsoft for a device code; the user completes it at the verification URI. */
export const requestDeviceCode = (clientId: string, scope: string): Effect.Effect<DeviceCode, EmailError> =>
  post(MICROSOFT_DEVICE_CODE_URL, { client_id: clientId, scope }).pipe(
    Effect.map((response) => ({
      deviceCode: typeof response.device_code === "string" ? response.device_code : "",
      userCode: typeof response.user_code === "string" ? response.user_code : "",
      verificationUri: typeof response.verification_uri === "string" ? response.verification_uri : "",
      expiresIn: typeof response.expires_in === "number" ? response.expires_in : 900,
      interval: typeof response.interval === "number" ? response.interval : 5,
    })),
    Effect.filterOrFail(
      (code) => code.deviceCode.length > 0 && code.userCode.length > 0,
      () => new EmailError({ reason: "the provider did not return a device code; check the client id and scope" }),
    ),
  )

/**
 * Poll Microsoft's token endpoint until the user authorizes, the code expires, or access
 * is denied. `authorization_pending` means keep waiting at the provider's interval;
 * anything else ends the attempt. Interruptions pass through untouched.
 */
export const pollDeviceToken = (
  clientId: string,
  deviceCode: string,
  interval: number,
): Effect.Effect<OAuthTokens, EmailError> => {
  const attempt = post(MICROSOFT_TOKEN_URL, {
    grant_type: "device_token",
    client_id: clientId,
    device_code: deviceCode,
  })
  const deadline = Date.now() + 15 * 60 * 1000
  const toTokens = (response: Record<string, unknown>): Effect.Effect<OAuthTokens, EmailError> => {
    const accessToken = typeof response.access_token === "string" ? response.access_token : undefined
    if (!accessToken) return Effect.fail(new EmailError({ reason: "the token response carried no access token" }))
    return Effect.succeed({
      accessToken,
      refreshToken: typeof response.refresh_token === "string" ? response.refresh_token : undefined,
      expiresAt: Date.now() + (typeof response.expires_in === "number" ? response.expires_in : 3600) * 1000,
    } satisfies OAuthTokens)
  }
  // Lazy self-recursion: each pending answer sleeps at the provider's interval and tries again.
  const poll: Effect.Effect<OAuthTokens, EmailError> = Effect.suspend(() =>
    attempt.pipe(
      Effect.andThen(toTokens),
      Effect.catchTag("Email.Error", (error) =>
        error.reason.includes("authorization_pending") && Date.now() < deadline
          ? Effect.sleep(Math.max(1, interval) * 1000).pipe(Effect.andThen(poll))
          : Effect.fail(
              new EmailError({
                reason: error.reason.includes("expired_token")
                  ? "the device code expired before authorization; start sign-in again"
                  : error.reason,
              }),
            ),
      ),
    ),
  )
  return poll
}

/** Exchange a refresh token for fresh access at the provider's token endpoint. */
export const refreshTokens = (
  flow: OAuthFlow,
  clientId: string,
  refreshToken: string,
  scope?: string,
): Effect.Effect<OAuthTokens, EmailError> =>
  post(flow === "google" ? GOOGLE_TOKEN_URL : MICROSOFT_TOKEN_URL, {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: refreshToken,
    // Google fixes scopes at consent time; Microsoft refresh may carry one.
    ...(flow === "microsoft" && scope && { scope }),
  }).pipe(
    Effect.flatMap((response) => {
      const accessToken = typeof response.access_token === "string" ? response.access_token : undefined
      if (!accessToken) return Effect.fail(new EmailError({ reason: "the refresh response carried no access token" }))
      return Effect.succeed({
        accessToken,
        refreshToken: typeof response.refresh_token === "string" ? response.refresh_token : refreshToken,
        expiresAt: Date.now() + (typeof response.expires_in === "number" ? response.expires_in : 3600) * 1000,
      } satisfies OAuthTokens)
    }),
  )

/** RFC 7636 PKCE pair for Google's installed-app flow: S256 challenge over a high-entropy verifier. */
export const pkcePair = (): Effect.Effect<{ verifier: string; challenge: string }, EmailError> =>
  Effect.tryPromise({
    try: async () => {
      const bytes = new Uint8Array(48)
      crypto.getRandomValues(bytes)
      const verifier = Buffer.from(bytes).toString("base64url")
      const digest = await crypto.subtle.digest("SHA-256", Buffer.from(verifier, "ascii"))
      const challenge = Buffer.from(new Uint8Array(digest)).toString("base64url")
      return { verifier, challenge }
    },
    catch: (error) => new EmailError({ reason: error instanceof Error ? error.message : String(error) }),
  })

/** Google's authorization URL for the loopback redirect; the state binds the callback to this attempt. */
export const googleAuthUrl = (
  clientId: string,
  scope: string,
  redirectUri: string,
  state: string,
  challenge: string,
): string => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    access_type: "offline",
    prompt: "consent",
  })
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

/** Exchange Google's authorization code (with the PKCE verifier) for tokens. */
export const exchangeGoogleCode = (
  clientId: string,
  code: string,
  verifier: string,
  redirectUri: string,
): Effect.Effect<OAuthTokens, EmailError> =>
  post(GOOGLE_TOKEN_URL, {
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  }).pipe(
    Effect.flatMap((response) => {
      const accessToken = typeof response.access_token === "string" ? response.access_token : undefined
      if (!accessToken) return Effect.fail(new EmailError({ reason: "the token response carried no access token" }))
      return Effect.succeed({
        accessToken,
        refreshToken: typeof response.refresh_token === "string" ? response.refresh_token : undefined,
        expiresAt: Date.now() + (typeof response.expires_in === "number" ? response.expires_in : 3600) * 1000,
      } satisfies OAuthTokens)
    }),
  )

export interface CallbackServer {
  readonly port: number
  /** Resolves with the authorization code once Google redirects back; fails on denial or timeout. */
  readonly code: Effect.Effect<string, EmailError>
  readonly stop: Effect.Effect<void>
}

const CALLBACK_PAGE =
  "<!doctype html><meta charset=\"utf-8\"><title>EVO sign-in</title>" +
  "<p style=\"font-family:sans-serif\">EVO email sign-in complete. You can close this tab.</p>"

/**
 * A one-shot loopback listener for Google's redirect. The state parameter binds the
 * callback to the sign-in attempt (CSRF); a wrong state is refused, not accepted.
 * The first settle wins (timer, denial and code all race through one gate).
 */
export const startCallbackServer = (expectedState: string, timeoutMs: number): Effect.Effect<CallbackServer, EmailError> =>
  Effect.sync(() => {
    let settled = false
    let resolveSettled: ((result: Promise<string>) => void) | undefined
    const settledPromise = new Promise<string>((resolve, reject) => {
      resolveSettled = (result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        result.then(resolve, reject)
      }
    })
    const settle = (result: Promise<string>) => resolveSettled?.(result)
    const timer = setTimeout(
      () => settle(Promise.reject(new EmailError({ reason: "the browser did not complete sign-in in time" }))),
      timeoutMs,
    )
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        const url = new URL(request.url)
        const state = url.searchParams.get("state")
        const failure = url.searchParams.get("error")
        const authCode = url.searchParams.get("code")
        const page = new Response(CALLBACK_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } })
        if (state !== expectedState) {
          settle(Promise.reject(new EmailError({ reason: "the sign-in callback carried an unknown state" })))
          return new Response("state mismatch", { status: 400 })
        }
        if (failure) settle(Promise.reject(new EmailError({ reason: `the provider denied access: ${failure}` })))
        else if (authCode) settle(Promise.resolve(authCode))
        return page
      },
    })
    return {
      port: server.port ?? 0,
      code: Effect.tryPromise({
        try: () => settledPromise,
        catch: (error) => (error instanceof EmailError ? error : new EmailError({ reason: String(error) })),
      }),
      stop: Effect.sync(() => {
        server.stop()
      }).pipe(Effect.orElseSucceed(() => undefined)),
    } satisfies CallbackServer
  })