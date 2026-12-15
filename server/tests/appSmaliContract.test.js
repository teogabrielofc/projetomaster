const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('legacy cookie jar loads the session for the actual request host', () => {
  const root = path.resolve(__dirname, '..', '..');
  const smali = fs.readFileSync(path.join(root, 'app', 'smali', 'com',
    'groundhog', 'multiplayermaster', 'core', 'retrofit', 'a', 'a.smali'), 'utf8');
  const method = smali.match(/\.method public loadForRequest\(Lokhttp3\/HttpUrl;\)Ljava\/util\/List;[\s\S]*?\.end method/);
  assert.ok(method, 'CookieJar.loadForRequest must exist');
  assert.match(method[0], /invoke-virtual \{p1\}, Lokhttp3\/HttpUrl;->host\(\)Ljava\/lang\/String;/,
    'cookies saved for the recreated server must be read from that server host');
  assert.doesNotMatch(method[0], /mcuser\.api\.mcpemaster\.com/,
    'the unavailable original domain cannot be the session lookup key');
});

test('main game list fragment triggers the first list refresh on initial resume', () => {
  const root = path.resolve(__dirname, '..', '..');
  const smali = fs.readFileSync(
    path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'ui', 'p.smali'),
    'utf8'
  );
  const match = smali.match(/\.method public onResume\(\)V[\s\S]*?\.end method/);

  assert.ok(match, 'onResume method should exist');
  assert.match(
    match[0],
    /if-eqz v0, :cond_0\s+:cond_0\s+invoke-virtual \{p0\}, Lcom\/groundhog\/multiplayermaster\/ui\/p;->c\(\)V/,
    'the first-resume branch should land on the list refresh'
  );
});

test('main game list fragment uses the HTTP list loader instead of the Pomelo path', () => {
  const root = path.resolve(__dirname, '..', '..');
  const smali = fs.readFileSync(
    path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'ui', 'p.smali'),
    'utf8'
  );
  const match = smali.match(/\.method private x\(\)V[\s\S]*?\.end method/);

  assert.ok(match, 'x method should exist');
  assert.match(match[0], /invoke-direct \{p0\}, Lcom\/groundhog\/multiplayermaster\/ui\/p;->m\(\)V/);
  assert.doesNotMatch(match[0], /invoke-direct \{p0\}, Lcom\/groundhog\/multiplayermaster\/ui\/p;->n\(\)V/);
});

test('local login stores its account credential in the Pomelo slot and clears stale room auth', () => {
  const root = path.resolve(__dirname, '..', '..');
  const login = fs.readFileSync(
    path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'ui', 'user', 'LoginActivity$3.smali'),
    'utf8'
  );
  const manager = fs.readFileSync(
    path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'core', 'n', 'h.smali'),
    'utf8'
  );
  const loginCallback = login.match(/\.method public a\(Lcom\/groundhog\/multiplayermaster\/core\/retrofit\/model\/BoxUserInfoResp;\)V[\s\S]*?\.end method/);
  const savePomeloCredential = manager.match(/\.method private B\(\)V[\s\S]*?\.end method/);

  assert.ok(loginCallback, 'local login response callback should exist');
  assert.match(loginCallback[0], /core\/n\/h;->e\(Ljava\/lang\/String;\)V/);
  assert.doesNotMatch(loginCallback[0], /core\/n\/h;->d\(Ljava\/lang\/String;\)V/,
    'account credentials must not be written to key_auth_token');
  const resetConnection = loginCallback[0].indexOf('core/g/b;->e()V');
  const saveAccountCredential = loginCallback[0].indexOf('core/n/h;->e(Ljava/lang/String;)V');
  const reconnect = loginCallback[0].indexOf('core/g/b;->j()V');
  assert.ok(resetConnection >= 0 && resetConnection < saveAccountCredential && saveAccountCredential < reconnect,
    'login must reconnect Pomelo only after replacing the account credential');
  assert.ok(savePomeloCredential, 'Pomelo credential persistence method should exist');
  assert.match(savePomeloCredential[0], /key_pomelo_token/);
  assert.match(savePomeloCredential[0], /const-string v1, "key_auth_token"[\s\S]*?const-string v2, ""[\s\S]*?invoke-interface \{v0, v1, v2\}, .*->putString/);
  assert.match(savePomeloCredential[0], /iput-object v2, p0, .*->j:Ljava\/lang\/String;/,
    'an old room token must also be cleared from the in-memory auth-token cache');
});

test('room-token response persists authToken without logging its value', () => {
  const root = path.resolve(__dirname, '..', '..');
  const smali = fs.readFileSync(
    path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'core', 'g', 'b.smali'),
    'utf8'
  );
  const method = smali.match(/\.method static synthetic a\(Lcom\/groundhog\/multiplayermaster\/serverapi\/netgen\/rsp\/GetTokenRsp;\)V[\s\S]*?\.end method/);

  assert.ok(method, 'GetTokenRsp callback should exist');
  assert.match(method[0], /GetTokenRsp;->authToken:Ljava\/lang\/String;/);
  assert.match(method[0], /core\/n\/h;->d\(Ljava\/lang\/String;\)V/);
  assert.doesNotMatch(method[0], /StringBuilder|lzh--->/,
    'the complete room token must not be copied into a log message');
});

test('logout calls the server before local clearing and never logs response credentials', () => {
  const root = path.resolve(__dirname, '..', '..');
  const fragmentPath = path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'ui', 'slideMenu', 'SlidingMenuFragment.smali');
  const fragment = fs.readFileSync(fragmentPath, 'utf8');
  const observerPath = path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'ui', 'slideMenu', 'SlidingMenuFragment$LogoutObserver.smali');
  const observer = fs.existsSync(observerPath) ? fs.readFileSync(observerPath, 'utf8') : '';
  const logoutAction = fragment.match(/\.method static synthetic a\(Lcom\/groundhog\/multiplayermaster\/ui\/slideMenu\/SlidingMenuFragment;\)V[\s\S]*?\.end method/);

  assert.ok(logoutAction, 'existing logout action should remain wired');
  assert.ok(logoutAction[0].includes('core/retrofit/af;->logout()Lc/c;'),
    'logout endpoint must be started from the logout action');
  assert.ok(logoutAction[0].indexOf('core/retrofit/af;->logout()Lc/c;') < logoutAction[0].indexOf('core/n/h;->n()V'),
    'server logout request must be sent before local credentials are cleared');
  assert.match(logoutAction[0], /Lc\/c;->a\(Lc\/d;\)Lc\/j;/,
    'logout must subscribe so the server revocation request is actually sent');
  assert.match(fragment, /core\/retrofit\/af;->clearSessionCookies\(\)V/);
  assert.ok(observer, 'a dedicated logout observer should exist');
  assert.match(observer, /onNext\(Ljava\/lang\/Object;\)V/);
  assert.match(observer, /onError\(Ljava\/lang\/Throwable;\)V/);
  assert.doesNotMatch(observer, /Throwable;->toString|Log;->|Lcom\/b\/a\/b;/,
    'the observer must not log credentials, tokens, response bodies, or exception text');
});

test('Retrofit logout sends the captured session credential and the cookie jar drops expired cookies', () => {
  const root = path.resolve(__dirname, '..', '..');
  const apiPath = path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'core', 'retrofit', 'r.smali');
  const wrapperPath = path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'core', 'retrofit', 'af.smali');
  const cookiePath = path.join(root, 'app', 'smali', 'com', 'groundhog', 'multiplayermaster', 'core', 'retrofit', 'a', 'a.smali');
  const api = fs.readFileSync(apiPath, 'utf8');
  const wrapper = fs.readFileSync(wrapperPath, 'utf8');
  const cookieJar = fs.readFileSync(cookiePath, 'utf8');

  assert.match(api, /\.method public abstract logout\(Ljava\/lang\/String;\)Lc\/c;[\s\S]*?retrofit2\/http\/Header;[\s\S]*?value = "mcboxkey"[\s\S]*?value = "\/api\/m\/mc\/v4\/user\/logout"/);
  assert.match(wrapper, /\.method public static logout\(\)Lc\/c;[\s\S]*?mcboxkey[\s\S]*?r;->logout\(Ljava\/lang\/String;\)Lc\/c;/);
  assert.match(wrapper, /\.method public static loginLocal\([\s\S]*?http:\/\/192\.168\.18\.150:3000\//);
  assert.match(wrapper, /\.method public static logout\(\)Lc\/c;[\s\S]*?http:\/\/192\.168\.18\.150:3000\//);
  assert.match(wrapper, /\.method public static clearSessionCookies\(\)V[\s\S]*?user_cookie[\s\S]*?\.end method/);
  assert.match(wrapper, /\.method public static clearSessionCookies\(\)V[\s\S]*?Map;->clear\(\)V[\s\S]*?SharedPreferences\$Editor;->clear\(\)/);
  assert.match(cookieJar, /Cookie;->expiresAt\(\)J/);
  assert.match(cookieJar, /\.method public loadForRequest\(Lokhttp3\/HttpUrl;\)Ljava\/util\/List;[\s\S]*?filterCookies/);
  assert.match(cookieJar, /\.method public saveFromResponse\(Lokhttp3\/HttpUrl;Ljava\/util\/List;\)V[\s\S]*?filterCookies/);
});
