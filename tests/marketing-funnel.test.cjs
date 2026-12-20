const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const labels = require('../funnel-labels.js');

const code = fs.readFileSync(path.join(__dirname, '..', 'experience.js'), 'utf8');
const collector = code.slice(code.indexOf('  var counted = new Set();'), code.indexOf('  visit();\n  var installGuide'));
const tagged = '?utm_source=youtube&utm_campaign=dailyfive_campaign03_202612&utm_content=dec03_seven_seconds';

test('classifies only approved tags and recognized referrer hostnames', () => {
  for (const source of ['instagram', 'youtube']) {
    for (const creative of ['dec07_word_tulip', 'dec09_scramble_whisk', 'dec11_word_otter', 'dec12_trivia_mars']) {
      const campaign = 'dailyfive_growth_batch01_202612';
      const query = `?utm_source=${source}&utm_campaign=${campaign}&utm_content=${creative}`;
      assert.equal(labels.classify(query, ''), `${source}:${campaign}:${creative}`);
    }
  }
  assert.equal(labels.classify(tagged + '&email=a@b.test', ''), 'youtube:dailyfive_campaign03_202612:dec03_seven_seconds');
  assert.equal(labels.classify(tagged.replace('dec03_seven_seconds', 'channel_profile'), ''), 'youtube:dailyfive_campaign03_202612:channel_profile');
  assert.equal(labels.classify('?utm_source=ig&utm_campaign=v5_playalong&utm_content=link_in_bio', ''), 'instagram:v5_playalong:link_in_bio');
  assert.equal(labels.classify('?utm_source=yt&utm_campaign=v5_playalong&utm_content=private_data', ''), 'youtube:untagged:unspecified');
  assert.equal(labels.classify('', 'https://www.google.co.in/search?q=private'), 'google:untagged:unspecified');
  assert.equal(labels.classify('', 'https://youtube.com.example.test/path'), 'unknown:untagged:unspecified');
  assert.equal(labels.classify('', 'https://www.thedailyfive.net/' + tagged), 'unknown:untagged:unspecified');
});

function page({game, storage, search = '', practice = false, date = '2026-12-05', analyticsSite = true}) {
  const requests = [];
  const window = {
    DFFunnelLabels: labels,
    fetch(url, options) {
      requests.push(options.body);
      assert.equal(url, '/api/daily-counts');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      return Promise.resolve();
    },
    addEventListener() {}
  };
  const context = vm.createContext({
    window, game, analyticsSite, practice, location: { search }, document: { referrer: '' },
    navigator: {}, DFDailyDate: { pageDate: date }, key: value => value,
    read: name => storage.get(name),
    localStorage: {setItem: (name, value) => storage.set(name, value)},
    completed: () => false, notePlay() {}, once() {}
  });
  vm.runInContext(collector, context);
  return { requests, run: source => vm.runInContext(source, context) };
}

test('reload counts page views; each daily game start and completion counts once per browser', () => {
  const storage = new Map();
  const homepage = page({game: 'home', storage, search: tagged});
  homepage.run("countActivity('game_complete')");
  assert.deepEqual(homepage.requests, ['funnel:home:page_view:youtube:dailyfive_campaign03_202612:dec03_seven_seconds']);
  for (const game of ['word', 'scramble', 'trivia']) {
    const current = page({game, storage, search: tagged});
    current.run("start(); start(); countActivity('game_complete'); countActivity('game_complete')");
    assert.deepEqual(current.requests.map(body => body.split(':')[2]), ['page_view', 'game_start', 'game_complete']);
    const reload = page({game, storage});
    reload.run("start(); countActivity('game_complete')");
    assert.deepEqual(reload.requests, [`funnel:${game}:page_view:unknown:untagged:unspecified`]);
    const tomorrow = page({game, storage, date: '2026-12-06'});
    tomorrow.run("start()");
    assert.deepEqual(tomorrow.requests.map(body => body.split(':')[2]), ['page_view', 'game_start']);
  }
  assert.deepEqual(page({game: 'word', storage, practice: true, analyticsSite: false}).requests, []);
  assert.equal([...storage.values()].every(value => /^\d{4}-\d{2}-\d{2}$/.test(value)), true);
});

test('internal routes carry approved public labels only and leave outside links alone', () => {
  const origin = 'https://www.thedailyfive.net';
  const source = labels.resolve(tagged + '&private=discard', '', '');
  for (const file of ['/play.html','/scramble.html','/trivia.html','/']) {
    const route = labels.route(file, origin, source, false);
    assert.equal(route.href, origin + file + '#df=' + source);
    assert.equal(labels.resolve('', origin, new URL(route.href).hash), source);
    assert.equal(labels.route(file, origin, source, true).href, origin + file + '#df-qa');
  }
  assert.equal(labels.resolve('', origin, '#df=google:untagged:private'), 'unknown:untagged:unspecified');
  assert.equal(labels.resolve('?utm_source=reddit', origin, '#df='+source), 'reddit:untagged:unspecified');
  for (const link of ['https://example.org/play.html','/privacy.html','/play.html?practice=1','/play.html#rules']) {
    assert.equal(labels.route(link,origin,source,false),null);
  }
});

test('home click, first valid guess and completion carry one label, QA stays silent', () => {
  const origin = 'https://www.thedailyfive.net';
  const source = 'youtube:dailyfive_campaign03_202612:dec03_seven_seconds';
  function open(game, search, hash) {
    const events = {}, requests = [], timers = [];
    const listen = (name, f) => events[name] = f;
    const context = vm.createContext({
      game, practice:false, location:{search,hash,hostname:'www.thedailyfive.net',origin},
      document:{referrer:'',addEventListener:listen},
      window:{DFFunnelLabels:labels,addEventListener:listen,removeEventListener(){},
        fetch:(url,options)=>{requests.push(options.body);return Promise.resolve();}},
      navigator:{}, DFDailyDate:{pageDate:'2026-12-20'},key:v=>v,
      setTimeout:f=>timers.push(f),localStorage:{setItem(){}}, read(){},
      completed:()=>false, notePlay(){},once(){}
    });
    vm.runInContext(code.slice(code.indexOf('  var analyticsSite'),code.indexOf('  var analyticsChoiceKey'))+
      collector+code.slice(code.indexOf('  // Decorate only'),code.indexOf('  mountAnalyticsChoice();')),context);
    return {events,requests,timers,context};
  }
  for (const qa of [false,true]) {
    const home = open('home',tagged,qa?'#df-qa':'');
    const link = {href:origin+'/play.html',hasAttribute:()=>false,getAttribute:()=> 'play.html',
      setAttribute:(key,v)=>{link[key]=v;}};
    home.events.click({target:{closest:()=>link}});
    const word = open('word','',new URL(link.href).hash);
    home.timers[0]();
    assert.equal(link.href,'play.html');
    word.events['df:start']();
    word.events['df:valid-guess']();
    word.events['df:valid-guess']();
    vm.runInContext("countActivity('game_complete')", word.context);
    assert.deepEqual([...home.requests,...word.requests],qa?[]:
      ['home:page_view','word:home_select','word:page_view','word:game_start','word:first_guess','word:game_complete']
      .map(e=>'funnel:'+e+':'+source));
  }
});

test('short links reach the matching game and never assume a specific network', () => {
  const routes = require('../vercel.json').routes;
  ['word','scramble','trivia','word','scramble','trivia','word'].forEach((game,i)=>{
    const day = 21+i;
    const route = routes.find(r => new RegExp('^'+r.src+'$').test('/d'+day));
    assert.equal(route.status,302);
    assert.equal(route.headers.Location,'/'+(game==='word'?'play':game)+'.html?p=d'+day);
    for(const source of ['youtube','instagram','social']){
      const label=labels.classify('?p=d'+day,source==='social'?'':'https://www.'+source+'.com/');
      assert.equal(label,source+':dailyfive_direct_play_202612:dec'+day+'_'+game);
      assert.ok(labels.allowed(...label.split(':')));
    }
  });
  assert.equal(labels.classify('?p=d28',''),'unknown:untagged:unspecified');
  assert.equal(labels.classify('','https://www.dailyguessinggames.com/'),'dailyguessinggames:untagged:unspecified');
});
