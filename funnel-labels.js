/* Public marketing labels shared by the browser and collector. */
(function (root) {
  'use strict';
  const domains = {
    social: [],
    dailyguessinggames: ['dailyguessinggames.com'],
    dailygamestoplay: ['dailygamestoplay.com'],
    google: ['google.com', 'google.co.in', 'google.co.uk'],
    youtube: ['youtube.com', 'youtu.be'],
    instagram: ['instagram.com'],
    reddit: ['reddit.com', 'redd.it'],
    pinterest: ['pinterest.com', 'pinterest.co.uk', 'pin.it'],
    threads: ['threads.net', 'threads.com']
  };
  const campaigns = {
    dailyfive_campaign03_202612: [
      'dec01_three_guesses', 'dec03_seven_seconds', 'dec06_overthink_trivia',
      'dec08_green_tile', 'dec10_scramble_difficulty', 'dec13_three_game_challenge',
      'channel_profile'
    ],
    dailyfive_growth_batch01_202612: [
      'dec07_word_tulip', 'dec09_scramble_whisk', 'dec11_word_otter', 'dec12_trivia_mars'
    ],
    dailyfive_direct_play_202612: ['dec13_word', 'dec21_word', 'dec22_scramble', 'dec23_trivia', 'dec24_word', 'dec25_scramble', 'dec26_trivia', 'dec27_word'],
    v5_playalong: ['hook_three', 'link_in_bio']
  };
  const unknown = 'unknown:untagged:unspecified';

  function allowed(source, campaign, creative) {
    const known = Object.hasOwn(domains, source);
    if (campaign === 'untagged' && creative === 'unspecified') return known || source === 'unknown';
    return known && Object.hasOwn(campaigns, campaign) && campaigns[campaign].includes(creative);
  }

  function classify(search, referrer) {
    const query = new URLSearchParams(search);
    const short = query.get('p');
    if (/^d2[1-7]$/.test(short)) {
      const creative = campaigns.dailyfive_direct_play_202612[Number(short.slice(1)) - 20];
      const referring = classify('', referrer).split(':')[0];
      const channel = ['youtube','instagram'].includes(referring) ? referring : 'social';
      return channel + ':dailyfive_direct_play_202612:' + creative;
    }
    const taggedSource = query.get('utm_source');
    const source = taggedSource === 'ig' ? 'instagram' : taggedSource === 'yt' ? 'youtube' : taggedSource;
    const campaign = query.get('utm_campaign');
    const creative = query.get('utm_content');
    if (allowed(source, campaign, creative)) return [source, campaign, creative].join(':');
    if (Object.hasOwn(domains, source)) return source + ':untagged:unspecified';
    try {
      const host = new URL(referrer).hostname;
      for (const [label, names] of Object.entries(domains)) {
        if (names.some(name => host === name || host.endsWith('.' + name))) {
          return label + ':untagged:unspecified';
        }
      }
    } catch (_) {}
    return unknown;
  }

  // A public label travels only with the internal link. No session or visitor key.
  function resolve(search, referrer, hash) {
    const direct = classify(search, referrer);
    if (direct !== unknown || !hash || !hash.startsWith('#df=')) return direct;
    const parts = hash.slice(4).split(':');
    return parts.length === 3 && allowed(...parts) ? parts.join(':') : unknown;
  }

  function route(link, origin, source, qa) {
    const url = new URL(link, origin);
    if (url.origin !== origin || url.search || (url.hash && !url.hash.startsWith('#df='))) return null;
    const game = ({'/play.html':'word','/scramble.html':'scramble','/trivia.html':'trivia','/':'home','/index.html':'home'})[url.pathname];
    if (!game) return null;
    url.hash = qa ? 'df-qa' : source === unknown ? '' : 'df=' + source;
    return {game, href:url.href};
  }

  const labels = { allowed, classify, resolve, route };
  if (typeof module === 'object' && module.exports) module.exports = labels;
  else root.DFFunnelLabels = labels;
})(globalThis);
