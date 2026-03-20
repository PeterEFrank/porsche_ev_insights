/**
 * Porsche Connect OAuth Flow
 *
 * Extracted from main server to run as a standalone authentication service
 */

import { JSDOM } from 'jsdom';
import fetch from 'node-fetch';
import crypto from 'crypto';

const CONFIG = {
  AUTHORIZATION_SERVER: 'identity.porsche.com',
  CLIENT_ID: 'qIkoJqlAXvbj4R3j12ct3zdinPId0Zbl',
  REDIRECT_URI: 'https://security.porsche.com/auth/en-GB/app/callback',
  SCOPES: [
    'openid', 'profile', 'email', 'offline_access', 'mbb', 'ssodb',
    'badge', 'vin', 'dealers', 'cars', 'charging', 'manageCharging',
    'pid:user_profile.porscheid:read', 'pid:user_profile.vehicles:read'
  ],
  USER_AGENT: 'de.porsche.one/18.26.09-row+162630 (android)'
};

// In-memory captcha session store (for handling captcha across requests)
const captchaSessionStore = new Map();

/**
 * Merge cookies from response into existing cookie string
 */
function mergeCookies(existingCookies, response) {
  const setCookies = response.headers.raw()['set-cookie'] || [];
  const cookieMap = new Map();

  // Parse existing cookies
  if (existingCookies) {
    existingCookies.split(';').forEach(c => {
      const [key, ...val] = c.trim().split('=');
      if (key) cookieMap.set(key, val.join('='));
    });
  }

  // Merge new cookies
  setCookies.forEach(cookie => {
    const [keyVal] = cookie.split(';');
    const [key, ...val] = keyVal.split('=');
    if (key) cookieMap.set(key.trim(), val.join('='));
  });

  return Array.from(cookieMap.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * Resolve relative or absolute URL
 */
function resolveUrl(locationHeader, baseUrl) {
  if (!locationHeader) return null;
  if (locationHeader.startsWith('http')) return locationHeader;
  return new URL(locationHeader, baseUrl).toString();
}

/**
 * Extract universal login context from Auth0 page
 */
function extractUniversalLoginContext(html) {
  // Try new format: window.universal_login_context=...atob("...")
  const base64Match = html.match(/window\.universal_login_context=.*?atob\("([^"]+)"\)/);
  if (base64Match) {
    try {
      const decoded = Buffer.from(base64Match[1], 'base64').toString('utf-8');
      return JSON.parse(decoded);
    } catch (e) {
      console.log('[OAuth] Failed to decode base64 context:', e.message);
    }
  }

  // Try old format: var _universal_login = {...}
  const match = html.match(/var\s+_universal_login\s*=\s*({[\s\S]*?});/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/**
 * Generate PKCE verifier
 */
function generatePKCEVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Build PKCE challenge from verifier
 */
function buildPKCEChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/**
 * Generate random state parameter
 */
function generateState() {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * Perform Porsche Connect OAuth login
 * @param {string} email - User email
 * @param {string} password - User password
 * @param {string} captchaCode - Optional captcha code
 * @returns {Promise<{success: boolean, tokens?: object, email?: string, error?: string, captchaRequired?: boolean, captchaImage?: string, captchaState?: string}>}
 */
export async function performPorscheLogin(email, password, captchaCode = null, captchaState = null) {
  try {
    const authBaseUrl = `https://${CONFIG.AUTHORIZATION_SERVER}`;
    let cookies = '';
    let loginState = '';
    let codeVerifier = generatePKCEVerifier();

    console.log('[OAuth] Starting login', { email, withCaptcha: !!captchaCode });

    // Check if this is a captcha retry (we have stored cookies)
    if (captchaCode && captchaState) {
      const storedSession = captchaSessionStore.get(captchaState);
      if (storedSession) {
        console.log('[OAuth] Resuming captcha session with stored cookies');
        cookies = storedSession.cookies;
        loginState = captchaState;
        codeVerifier = storedSession.codeVerifier || codeVerifier;
        captchaSessionStore.delete(captchaState);
      } else {
        console.log('[OAuth] No stored session for captcha state, starting fresh');
      }
    }

    // Only do step 1 if we don't have cookies from a captcha session
    if (!cookies) {
      const state = generateState();
      const scope = CONFIG.SCOPES.join(' ');
      const codeChallenge = buildPKCEChallenge(codeVerifier);

      // Step 1: Initialize authorization request with PKCE
      const authUrl = new URL(`https://${CONFIG.AUTHORIZATION_SERVER}/authorize`);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', CONFIG.CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', CONFIG.REDIRECT_URI);
      authUrl.searchParams.set('scope', scope);
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('audience', 'https://api.porsche.com');
      authUrl.searchParams.set('response_mode', 'query');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      console.log('[OAuth] Step 1: Initiating OAuth with PKCE');
      const authResponse = await fetch(authUrl.toString(), {
        method: 'GET',
        headers: { 'User-Agent': CONFIG.USER_AGENT },
        redirect: 'manual'
      });

      console.log('[OAuth] Step 1 response:', authResponse.status);
      cookies = mergeCookies(cookies, authResponse);

      // Follow redirects to get to login page
      let location = resolveUrl(authResponse.headers.get('location'), authBaseUrl);
      console.log('[OAuth] Redirect to login:', location);
      let loginPageHtml = '';

      // Extract state from the redirect URL query params (most reliable method)
      if (location) {
        try {
          const redirectUrl = new URL(location);
          const urlState = redirectUrl.searchParams.get('state');
          if (urlState) {
            loginState = urlState;
            console.log('[OAuth] Extracted state from redirect URL');
          }
        } catch { /* ignore parse errors */ }

        // Follow redirect chain to the actual login page, collecting cookies at each hop
        let loginPageUrl = location;
        let loginPageResponse;
        for (let i = 0; i < 5; i++) {
          loginPageResponse = await fetch(loginPageUrl, {
            headers: {
              'User-Agent': CONFIG.USER_AGENT,
              'Cookie': cookies
            },
            redirect: 'manual'
          });
          cookies = mergeCookies(cookies, loginPageResponse);
          console.log('[OAuth] Login page fetch attempt', i, 'status:', loginPageResponse.status);
          if (loginPageResponse.status === 302 || loginPageResponse.status === 301) {
            loginPageUrl = resolveUrl(loginPageResponse.headers.get('location'), authBaseUrl);
            console.log('[OAuth] Login page redirect:', loginPageUrl);
          } else {
            break;
          }
        }
        loginPageHtml = await loginPageResponse.text();
      } else {
        loginPageHtml = await authResponse.text();
      }

      // Always try universal login context (ACUL pages embed state in base64 JSON)
      const ulContext = extractUniversalLoginContext(loginPageHtml);
      if (ulContext) {
        console.log('[OAuth] Universal login context found');
        if (ulContext.state) {
          console.log('[OAuth] Using state from universal login context');
          loginState = ulContext.state;
        }
      } else {
        console.log('[OAuth] No universal login context found, checking hidden input');
        if (!loginState) {
          const dom = new JSDOM(loginPageHtml);
          const stateInput = dom.window.document.querySelector('input[name="state"]');
          loginState = stateInput?.value || state;
          console.log('[OAuth] Extracted state:', stateInput ? 'hidden input' : 'generated fallback');
        }
      }
    }

    // Step 2: Submit email (identifier-first flow)
    const effectiveState = captchaState || loginState;

    console.log('[OAuth] Step 2: Submitting email', { withCaptcha: !!captchaCode });
    const identifierUrl = `https://${CONFIG.AUTHORIZATION_SERVER}/u/login/identifier`;

    const identifierBody = {
      state: effectiveState,
      username: email,
      'js-available': 'true',
      'webauthn-available': 'false',
      'is-brave': 'false',
      'webauthn-platform-available': 'false',
      action: 'default'
    };

    // Add captcha if provided
    if (captchaCode) {
      identifierBody.captcha = captchaCode;
    }

    const identifierResponse = await fetch(identifierUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': CONFIG.USER_AGENT,
        'Cookie': cookies
      },
      body: new URLSearchParams(identifierBody).toString(),
      redirect: 'manual'
    });

    cookies = mergeCookies(cookies, identifierResponse);
    console.log('[OAuth] Step 2 response:', identifierResponse.status);

    if (identifierResponse.status === 400) {
      const errorHtml = await identifierResponse.text();
      const errorContext = extractUniversalLoginContext(errorHtml);

      console.log('[OAuth] Step 2 error HTML length:', errorHtml.length);
      console.log('[OAuth] Step 2 error HTML preview:', errorHtml.substring(0, 500));

      // Save full HTML for debugging
      const fs = await import('fs');
      await fs.promises.writeFile('/tmp/porsche-error.html', errorHtml);
      console.log('[OAuth] Saved full error HTML to /tmp/porsche-error.html');

      console.log('[OAuth] Step 2 error context:', JSON.stringify({
        hasContext: !!errorContext,
        screenType: errorContext?.screen?.name,
        errors: errorContext?.screen?.errors,
        error: errorContext?.screen?.error,
        captcha: errorContext?.screen?.captcha ? 'present' : 'missing'
      }, null, 2));

      // Check for captcha in ACUL context (new Auth0 Universal Login)
      const captchaFromContext = errorContext?.screen?.captcha?.image;
      // Also check legacy HTML captcha
      const dom = new JSDOM(errorHtml);
      const captchaImg = dom.window.document.querySelector('img[alt="captcha"]');
      const captchaSrc = captchaFromContext || captchaImg?.getAttribute('src');

      if (captchaSrc) {
        console.log('[OAuth] Captcha required');

        // Extract state from the error page context (may differ from original)
        const captchaPageState = errorContext?.transaction?.state || effectiveState;

        captchaSessionStore.set(captchaPageState, {
          cookies,
          email,
          codeVerifier,
          timestamp: Date.now()
        });

        // Clean up old captcha sessions (older than 5 minutes)
        for (const [key, value] of captchaSessionStore.entries()) {
          if (Date.now() - value.timestamp > 300000) {
            captchaSessionStore.delete(key);
          }
        }

        return {
          success: false,
          captchaRequired: true,
          captchaImage: captchaSrc,
          captchaState: captchaPageState
        };
      }

      // No captcha — check for other errors in context
      const errorMsg = errorContext?.screen?.errors?.[0]?.message
        || errorContext?.screen?.error?.message
        || 'Invalid email address';
      console.log('[OAuth] Step 2 error:', errorMsg);
      return { success: false, error: errorMsg };
    }

    // Step 2b: Follow redirect to password page (collects session cookies)
    if (identifierResponse.status === 302) {
      let idRedirect = resolveUrl(identifierResponse.headers.get('location'), authBaseUrl);
      console.log('[OAuth] Step 2b: Following identifier redirect:', idRedirect);
      for (let i = 0; i < 5 && idRedirect; i++) {
        const idRedirectResp = await fetch(idRedirect, {
          headers: { 'User-Agent': CONFIG.USER_AGENT, 'Cookie': cookies },
          redirect: 'manual'
        });
        cookies = mergeCookies(cookies, idRedirectResp);
        if (idRedirectResp.status === 302 || idRedirectResp.status === 301) {
          idRedirect = resolveUrl(idRedirectResp.headers.get('location'), authBaseUrl);
          console.log('[OAuth] Step 2b redirect', i+1, ':', idRedirect);
        } else {
          const pwPageHtml = await idRedirectResp.text();
          const pwDom = new JSDOM(pwPageHtml);
          const pwStateInput = pwDom.window.document.querySelector('input[name="state"]');
          if (pwStateInput?.value) {
            console.log('[OAuth] Updated state from password page');
            loginState = pwStateInput.value;
          }
          break;
        }
      }
    }

    // Step 3: Submit password
    console.log('[OAuth] Step 3: Submitting password');
    const passwordUrl = `https://${CONFIG.AUTHORIZATION_SERVER}/u/login/password`;
    const passwordResponse = await fetch(passwordUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': CONFIG.USER_AGENT,
        'Cookie': cookies
      },
      body: new URLSearchParams({
        state: loginState,
        username: email,
        password: password,
        action: 'default'
      }).toString(),
      redirect: 'manual'
    });

    cookies = mergeCookies(cookies, passwordResponse);
    console.log('[OAuth] Step 3 response:', passwordResponse.status);

    if (passwordResponse.status === 400) {
      return { success: false, error: 'invalid_credentials' };
    }

    // Step 4: Follow redirects to get authorization code
    // This may include passkey enrollment pages that need to be skipped
    let codeLocation = resolveUrl(passwordResponse.headers.get('location'), authBaseUrl);
    console.log('[OAuth] Step 4: Following redirects, start:', codeLocation);
    let authCode = null;

    for (let i = 0; i < 15 && codeLocation && !authCode; i++) {
      // Check if this URL contains the authorization code
      if (codeLocation.includes('code=')) {
        try {
          const codeUrl = new URL(codeLocation);
          authCode = codeUrl.searchParams.get('code');
        } catch {
          const codeMatch = codeLocation.match(/[?&]code=([^&]+)/);
          if (codeMatch) authCode = codeMatch[1];
        }
        break;
      }

      const redirectResponse = await fetch(codeLocation, {
        headers: {
          'User-Agent': CONFIG.USER_AGENT,
          'Cookie': cookies
        },
        redirect: 'manual'
      });

      cookies = mergeCookies(cookies, redirectResponse);

      if (redirectResponse.status === 302 || redirectResponse.status === 301 || redirectResponse.status === 303) {
        codeLocation = resolveUrl(redirectResponse.headers.get('location'), authBaseUrl);
        console.log('[OAuth] Step 4 redirect', i+1, ':', codeLocation);
      } else {
        // Got an HTML page - check if it's a passkey enrollment prompt
        const pageHtml = await redirectResponse.text();
        const loginContext = extractUniversalLoginContext(pageHtml);

        if (loginContext && (pageHtml.includes('passkey') || pageHtml.includes('webauthn'))) {
          console.log('[OAuth] Passkey enrollment page detected, skipping');

          // Extract state from the context or the page
          const dom = new JSDOM(pageHtml);
          const stateInput = dom.window.document.querySelector('input[name="state"]');
          const passkeyState = stateInput?.value || loginState;

          // Skip passkey enrollment
          const skipResponse = await fetch(codeLocation, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': CONFIG.USER_AGENT,
              'Cookie': cookies
            },
            body: new URLSearchParams({
              state: passkeyState,
              action: 'abort-passkey-enrollment',
              'acul-sdk': '@auth0/auth0-acul-js@1.2.0'
            }).toString(),
            redirect: 'manual'
          });

          cookies = mergeCookies(cookies, skipResponse);
          codeLocation = resolveUrl(skipResponse.headers.get('location'), authBaseUrl);
          console.log('[OAuth] Passkey skip redirect:', codeLocation);
        } else {
          console.log('[OAuth] Got non-redirect page');
          break;
        }
      }
    }

    if (!authCode) {
      console.error('[OAuth] Failed to obtain auth code, last location:', codeLocation);
      return { success: false, error: 'auth_code_failure' };
    }

    console.log('[OAuth] Got authorization code, exchanging for tokens');

    // Step 5: Exchange code for tokens (with PKCE code_verifier)
    const tokenUrl = `https://${CONFIG.AUTHORIZATION_SERVER}/oauth/token`;
    const tokenBody = {
      grant_type: 'authorization_code',
      client_id: CONFIG.CLIENT_ID,
      code: authCode,
      redirect_uri: CONFIG.REDIRECT_URI,
      code_verifier: codeVerifier
    };

    const tokenResponse = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': CONFIG.USER_AGENT
      },
      body: new URLSearchParams(tokenBody).toString()
    });

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      console.error('[OAuth] Token exchange failed:', errorText);
      return { success: false, error: 'token_exchange_failed' };
    }

    const tokens = await tokenResponse.json();

    console.log('[OAuth] Login successful, tokens obtained');

    return {
      success: true,
      tokens: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: Date.now() + (tokens.expires_in * 1000)
      },
      email
    };

  } catch (error) {
    console.error('[OAuth] Login error:', error.message);
    return { success: false, error: 'internal_error' };
  }
}
