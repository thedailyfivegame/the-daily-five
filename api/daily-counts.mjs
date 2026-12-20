import { sign } from 'node:crypto';
import labels from '../funnel-labels.js';

const project = 'thedailyfive-f7103';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const allowedOrigins = new Set(['https://www.thedailyfive.net', 'https://thedailyfive.net']);
const allowedEvents = /^(?:(?:word|scramble|trivia):(?:page_view|game_start|game_complete)|home:page_view|visitor:(?:unique_browser|returning_browser))(?![\s\S])/;
const allowedAttribution = /^attributed:(instagram|youtube|pinterest|threads|reddit):(dailyfive_campaign\d{2}_\d{6}):([a-z0-9_]{1,32})$/;
const funnelEvent = /^funnel:(home|word|scramble|trivia):(page_view|game_start|game_complete|home_select|first_guess):([a-z0-9]+):([a-z0-9_]+):([a-z0-9_]+)(?![\s\S])/;
const database = `projects/${project}/databases/(default)`;
const dateInIndia = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
let cachedToken;
let refreshingToken;

async function requestToken() {
  const { client_email, private_key } = JSON.parse(process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS);
  const issuedAt = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = encode({
    iss: client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: tokenUrl,
    iat: issuedAt,
    exp: issuedAt + 3600
  });
  const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + claims;
  const assertion = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), private_key).toString('base64url');
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error('Firestore authentication failed');
  const { access_token, expires_in } = await response.json();
  if (!access_token) throw new Error('Firestore access token unavailable');
  cachedToken = { value: access_token, expiresAt: issuedAt + expires_in - 60 };
  return cachedToken.value;
}

function accessToken() {
  if (cachedToken?.expiresAt > Date.now() / 1000) return cachedToken.value;
  refreshingToken ??= requestToken().finally(() => { refreshingToken = undefined; });
  return refreshingToken;
}

async function handler(request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const origin = request.headers.get('origin');
  if (!allowedOrigins.has(origin) || request.headers.get('sec-fetch-site') !== 'same-origin') {
    return new Response(null, { status: 403 });
  }
  if (!request.headers.get('content-type')?.startsWith('text/plain')) return new Response(null, { status: 415 });
  const event = await request.text();
  if (event.length > 140) return new Response(null, { status: 400 });
  const funnel = event.match(funnelEvent);
  const legacy = event.match(allowedAttribution);
  const attribution = legacy && labels.allowed(...legacy.slice(1)) ? legacy : null;
  if (funnel) {
    const [, page, action, source, campaign, creative] = funnel;
    if ((page === 'home' && action !== 'page_view') || (action === 'first_guess' && page !== 'word') || !labels.allowed(source, campaign, creative)) {
      return new Response(null, { status: 400 });
    }
  } else if (!allowedEvents.test(event) && !attribution) {
    return new Response(null, { status: 400 });
  }
  if (!process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS) return new Response(null, { status: 503 });

  const parts = Object.fromEntries(dateInIndia.formatToParts(new Date()).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month.padStart(2, '0')}-${parts.day.padStart(2, '0')}`;
  const [game, action] = event.split(':');
  const field = attribution
    ? 'attributed_' + attribution[1] + '_' + attribution[2] + '_' + attribution[3]
    : game === 'visitor'
      ? action === 'unique_browser' ? 'optin_unique_browsers' : 'optin_returning_browsers'
      : `${game}_${action}`;
  const fields = funnel
    ? [`${funnel[1]}_${funnel[2]}`, `funnel.${funnel[1]}_${funnel[2]}.${funnel.slice(3).join('__')}`]
    : [field];
  try {
    const result = await fetch(`https://firestore.googleapis.com/v1/${database}/documents:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{ transform: {
        document: `${database}/documents/daily_activity_counts/${date}`,
        fieldTransforms: fields.map(fieldPath => ({ fieldPath, increment: { integerValue: '1' } }))
      } }] }),
      signal: AbortSignal.timeout(4000)
    });
    return new Response(null, { status: result.ok ? 204 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

export default { fetch: handler };
