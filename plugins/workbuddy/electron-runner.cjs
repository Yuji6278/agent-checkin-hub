'use strict';
// Self-contained WorkBuddy Electron-Node worker (local private deployment only).
// Runs inside WorkBuddy-app.exe with ELECTRON_RUN_AS_NODE=1.
// Tokens stay strictly in process memory, never written to disk/stdout/logs, never mutating cc-switch.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const ALLOWED_STATUS_KEYS = [
  'active', 'today_checked_in', 'streak_days', 'daily_credit', 'today_credit',
  'is_streak_day', 'next_streak_day', 'total_credits', 'season',
  'start_time', 'end_time', 'theme_name', 'activity_name'
];
const KNOWN_ERRORS = new Set([
  'CLIENT_NOT_FOUND', 'CLIENT_COMPATIBILITY_ERROR', 'LOGIN_KEY_UNAVAILABLE', 'LOGIN_REQUIRED',
  'UNEXPECTED_AUTH_DOMAIN', 'NETWORK_ERROR', 'STATUS_QUERY_FAILED', 'CHECKIN_NOT_CONFIRMED',
  'ACCOUNT_DECRYPT_FAILED', 'KEYBLOB_UNAVAILABLE', 'CC_SWITCH_UNREADABLE'
]);

const keepAlive = setInterval(() => {}, 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let mods = null;
let protector = null;
let currentKeyId = null;
let configured = false;

function parseArgs(argv) {
  const opts = { verifyOnly: false, clientDir: '', ccSwitchPath: '', skipDone: new Set() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--verify-only') opts.verifyOnly = true;
    else if (argv[i] === '--client-dir' && argv[i + 1]) opts.clientDir = argv[++i];
    else if (argv[i] === '--cc-switch-path' && argv[i + 1]) opts.ccSwitchPath = argv[++i];
    else if (argv[i] === '--skip-done' && argv[i + 1]) {
      for (const item of argv[++i].split(',').filter(Boolean)) opts.skipDone.add(item);
    }
  }
  return opts;
}

function loadClientModules(clientDir) {
  const ofs = require('original-fs');
  const archive = path.join(clientDir, 'resources', 'app.asar');
  if (!fs.existsSync(archive)) throw Error('CLIENT_NOT_FOUND');
  const fd = ofs.openSync(archive, 'r');
  let index;
  let dataBase;
  try {
    const head = Buffer.alloc(16);
    ofs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(12);
    if (headerSize > 64 * 1024 * 1024) throw Error('CLIENT_COMPATIBILITY_ERROR');
    const header = Buffer.alloc(headerSize);
    ofs.readSync(fd, header, 0, headerSize, 16);
    index = JSON.parse(header.toString());
    dataBase = 8 + head.readUInt32LE(4);
  } finally {
    ofs.closeSync(fd);
  }

  const files = index.files && index.files.main && index.files.main.files;
  if (!files) throw Error('CLIENT_COMPATIBILITY_ERROR');
  const textCache = {};
  function readEntryText(name) {
    if (textCache[name] !== undefined) return textCache[name];
    const entry = files[name];
    if (!entry || entry.unpacked || typeof entry.size !== 'number' || entry.size > 16 * 1024 * 1024) {
      throw Error('CLIENT_COMPATIBILITY_ERROR');
    }
    const f = ofs.openSync(archive, 'r');
    let bytes;
    try {
      bytes = Buffer.alloc(entry.size);
      ofs.readSync(f, bytes, 0, entry.size, dataBase + Number(entry.offset));
    } finally {
      ofs.closeSync(f);
    }
    textCache[name] = bytes.toString('utf8');
    return textCache[name];
  }

  const cache = {};
  function load(name) {
    if (cache[name]) return cache[name].exports;
    const text = readEntryText(name);
    const fake = path.join(clientDir, 'runtime', name);
    const mod = new Module(fake, module);
    cache[name] = mod;
    mod.filename = fake;
    mod.require = (id) => (id.startsWith('./') ? load(id.slice(2)) : require(id));
    mod._compile(text, fake);
    return mod.exports;
  }

  function initEsmModule(exp) {
    for (const val of Object.values(exp)) {
      if (typeof val === 'function' && val.length === 0 && !val.name) {
        const srcText = Function.prototype.toString.call(val);
        if (/^\(\)=>\{if\(/.test(srcText) && srcText.includes('=0')) val();
      }
    }
  }

  function findExportByName(list, fnName) {
    for (const exp of list) {
      for (const val of Object.values(exp)) {
        if (typeof val === 'function' && val.name === fnName) return val;
      }
    }
    return null;
  }

  const cred = load('credential-protection.js');
  initEsmModule(cred);
  const loaded = [cred];

  let normalizeBuildKeys = findExportByName(loaded, 'normalizeAtRestBuildKeyCapabilities');
  let loadKeyblob = findExportByName(loaded, 'loadOrCreateKeyblobMasterKey');
  if (!normalizeBuildKeys || !loadKeyblob) {
    for (const name of Object.keys(files)) {
      if (!name.endsWith('.js') || name === 'credential-protection.js') continue;
      const entry = files[name];
      if (!entry || entry.unpacked || typeof entry.size !== 'number' || entry.size > 4 * 1024 * 1024) continue;
      const text = readEntryText(name);
      if (text.includes('function normalizeAtRestBuildKeyCapabilities') || text.includes('function loadOrCreateKeyblobMasterKey')) {
        const extra = load(name);
        initEsmModule(extra);
        loaded.push(extra);
        if (!normalizeBuildKeys) normalizeBuildKeys = findExportByName(loaded, 'normalizeAtRestBuildKeyCapabilities');
        if (!loadKeyblob) loadKeyblob = findExportByName(loaded, 'loadOrCreateKeyblobMasterKey');
        if (normalizeBuildKeys && loadKeyblob) break;
      }
    }
  }

  const configure = findExportByName(loaded, 'configureCredentialProtection');
  const dispose = findExportByName(loaded, 'disposeCredentialProtection');
  const createFieldCodec = findExportByName(loaded, 'createCredentialFieldCodec');
  const authFields = Object.values(cred).find((val) =>
    Array.isArray(val) &&
    val.some((item) => item && Array.isArray(item.path) && item.path[0] === 'auth' && item.path[1] === 'accessToken') &&
    val.some((item) => item && Array.isArray(item.path) && item.path[0] === 'auth' && item.path[1] === 'refreshToken')
  );

  if (!normalizeBuildKeys || !configure || !dispose || !createFieldCodec || !authFields) {
    throw Error('CLIENT_COMPATIBILITY_ERROR');
  }
  return { normalizeBuildKeys, loadKeyblob, configure, dispose, createFieldCodec, authFields };
}

function safeStatus(data) {
  const safe = {};
  for (const key of ALLOWED_STATUS_KEYS) {
    if (Object.hasOwn(data, key)) safe[key] = data[key];
  }
  return safe;
}

async function request(endpoint, token) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch('https://www.workbuddy.cn/v2/billing/meter/' + endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(15000)
      });
      const body = await res.json().catch(() => ({}));
      if (res.status >= 500 && attempt < 2) {
        await sleep((attempt + 1) * 2000);
        continue;
      }
      return { http: res.status, code: body.code, data: body.data };
    } catch {
      if (attempt === 2) throw Error('NETWORK_ERROR');
      await sleep((attempt + 1) * 2000);
    }
  }
  return { http: 0, code: undefined, data: undefined };
}

function useKey(key) {
  if (configured && currentKeyId === key.keyId) return true;
  if (configured) {
    try { mods.dispose(); } catch {}
    configured = false;
    currentKeyId = null;
  }
  const ok = mods.configure({ policy: 'fields', symmetricKey: { keyId: key.keyId, key: Buffer.from(key.key) } });
  if (ok) {
    configured = true;
    currentKeyId = key.keyId;
  }
  return ok;
}

function decodeSession(infoObj, candidates) {
  for (const key of candidates) {
    if (!key || !key.key || !useKey(key)) continue;
    try {
      const codec = mods.createFieldCodec({ purpose: 'workbuddy-auth-session', resourceId: 'auth/workbuddy-desktop.info' });
      try {
        const res = codec.decode(infoObj, mods.authFields);
        const session = res && res.value;
        if (session && session.auth && typeof session.auth.accessToken === 'string' && session.auth.accessToken) return session;
      } finally {
        try { codec.dispose(); } catch {}
      }
    } catch {}
  }
  return null;
}

function unwrapKeyblob(kbBuffer) {
  if (typeof mods.loadKeyblob !== 'function') throw Error('KEYBLOB_UNAVAILABLE');
  const tmp = path.join(os.tmpdir(), 'wbk-' + process.pid + '-' + Math.random().toString(16).slice(2) + '.keyblob');
  fs.writeFileSync(tmp, kbBuffer, { mode: 0o600 });
  try {
    const res = mods.loadKeyblob({
      keyblobPath: tmp,
      protectorKey: { keyId: protector.keyId, key: Buffer.from(protector.key) },
      createIfMissing: false
    });
    return res && res.status === 'available' && res.value ? res.value : null;
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function readCcSwitchAccounts(ccPath) {
  if (!ccPath || !fs.existsSync(ccPath)) return [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(ccPath, 'utf8'));
  } catch {
    throw Error('CC_SWITCH_UNREADABLE');
  }
  const accounts = data && data.accounts;
  if (!accounts || typeof accounts !== 'object') return [];
  return Object.entries(accounts).map(([id, raw]) => ({ id, raw }));
}

async function processAccount(decoded, opts) {
  const entry = {
    source: decoded.source,
    label: decoded.label,
    uid: decoded.uid || null,
    success: false,
    action: 'none',
    keyExpiresAt: decoded.keyExpiresAt || null,
    keyRefreshExpiresAt: decoded.keyRefreshExpiresAt || null
  };
  if (decoded.preError) {
    entry.error = decoded.preError;
    return entry;
  }
  const token = decoded.token;
  try {
    const before = await request('checkin-activity-status', token);
    if (before.http === 401 || before.http === 403) {
      entry.error = 'LOGIN_REQUIRED';
      return entry;
    }
    if (before.code !== 0 || !before.data) {
      entry.error = 'STATUS_QUERY_FAILED';
      return entry;
    }
    const skipKey = decoded.uid ? `wb_${String(decoded.uid).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48)}:daily-checkin` : '';
    if (opts.verifyOnly || (skipKey && opts.skipDone.has(skipKey) && before.data.today_checked_in)) {
      entry.status = safeStatus(before.data);
      entry.action = before.data.today_checked_in ? 'already_checked_in' : (before.data.active ? 'verified' : 'activity_inactive');
      entry.success = true;
      return entry;
    }

    if (before.data.active && !before.data.today_checked_in) {
      const claim = await request('daily-checkin', token);
      entry.action = claim.code === 0 ? 'claimed' : claim.code === 10001 ? 'already_checked_in' : 'claim_failed';
    } else {
      entry.action = before.data.today_checked_in ? 'already_checked_in' : 'activity_inactive';
    }

    const after = await request('checkin-activity-status', token);
    if (after.http === 401 || after.http === 403) {
      entry.error = 'LOGIN_REQUIRED';
      return entry;
    }
    if (after.code !== 0 || !after.data) {
      entry.error = 'STATUS_QUERY_FAILED';
      return entry;
    }
    entry.status = safeStatus(after.data);
    entry.success = after.data.active === true && after.data.today_checked_in === true;
    if (!entry.success && after.data.active) entry.error = 'CHECKIN_NOT_CONFIRMED';
  } catch (err) {
    entry.error = KNOWN_ERRORS.has(err.message) ? err.message : 'STATUS_QUERY_FAILED';
  }
  return entry;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = { time: new Date().toISOString(), success: false, accounts: [], ccSwitchError: null, clientDir: path.basename(opts.clientDir || '') };
  try {
    mods = loadClientModules(opts.clientDir);
    const native = process._linkedBinding('electron_browser_workbuddy_storage');
    const keys = mods.normalizeBuildKeys(native.loggerGet());
    if (!keys || !keys.symmetric || keys.symmetric.status !== 'available' || !keys.symmetric.value) {
      throw Error('LOGIN_KEY_UNAVAILABLE');
    }
    protector = { keyId: keys.symmetric.value.keyId, key: Buffer.from(keys.symmetric.value.key) };
    try { keys.symmetric.value.key.fill(0); } catch {}

    // Step 1: Decode ALL accounts BEFORE firing any HTTP requests, then deduplicate by stable uid!
    const rawCandidates = [];
    const localFile = path.join(process.env.LOCALAPPDATA || '', 'CodeBuddyExtension', 'Data', 'Public', 'auth', 'workbuddy-desktop.info');
    if (fs.existsSync(localFile + '.logout') || !fs.existsSync(localFile)) {
      rawCandidates.push({ source: 'local', label: '本机账号', preError: 'LOGIN_REQUIRED' });
    } else {
      let info = null;
      try { info = JSON.parse(fs.readFileSync(localFile, 'utf8')); } catch {}
      if (!info) rawCandidates.push({ source: 'local', label: '本机账号', preError: 'LOGIN_REQUIRED' });
      else rawCandidates.push({ source: 'local', label: '本机账号', info, keyCandidates: [protector] });
    }

    let ccItems = [];
    try {
      ccItems = readCcSwitchAccounts(opts.ccSwitchPath);
    } catch (err) {
      result.ccSwitchError = KNOWN_ERRORS.has(err.message) ? err.message : 'CC_SWITCH_UNREADABLE';
    }
    for (const item of ccItems) {
      const bundle = item.raw && item.raw.bundle;
      if (!bundle || typeof bundle.info !== 'string' || typeof bundle.keyblob !== 'string') continue;
      let info;
      let key = null;
      try { info = JSON.parse(Buffer.from(bundle.info, 'base64').toString('utf8')); } catch { continue; }
      try { key = unwrapKeyblob(Buffer.from(bundle.keyblob, 'base64')); } catch {}
      rawCandidates.push({
        source: 'ccswitch',
        label: (item.raw && item.raw.nickname) || item.id.slice(0, 8),
        uid: item.id,
        info,
        keyCandidates: key ? [key, protector] : [protector]
      });
    }

    const decodedList = [];
    const seenUids = new Set();
    for (const cand of rawCandidates) {
      if (cand.preError) {
        decodedList.push(cand);
        continue;
      }
      let session = null;
      try { session = decodeSession(cand.info, cand.keyCandidates); } catch {}
      if (!session) {
        decodedList.push({ source: cand.source, label: cand.label, uid: cand.uid || null, preError: 'ACCOUNT_DECRYPT_FAILED' });
        continue;
      }
      const uid = (session.account && session.account.uid) || cand.uid || null;
      if (uid && seenUids.has(String(uid))) continue; // Pre-request deduplication!
      if (uid) seenUids.add(String(uid));
      const label = (session.account && session.account.nickname) || cand.label;
      if (session.auth.domain !== 'www.workbuddy.cn') {
        decodedList.push({ source: cand.source, label, uid, preError: 'UNEXPECTED_AUTH_DOMAIN' });
        continue;
      }
      decodedList.push({
        source: cand.source,
        label,
        uid,
        token: session.auth.accessToken,
        keyExpiresAt: session.auth.expiresAt ? new Date(session.auth.expiresAt).toISOString() : null,
        keyRefreshExpiresAt: session.auth.refreshExpiresAt ? new Date(session.auth.refreshExpiresAt).toISOString() : null
      });
    }

    // Step 2: Execute API calls strictly on deduplicated accounts
    for (const acc of decodedList) {
      result.accounts.push(await processAccount(acc, opts));
      acc.token = null;
    }
    result.success = !result.ccSwitchError && result.accounts.length > 0 && result.accounts.every((a) => a.success);
  } catch (err) {
    result.error = KNOWN_ERRORS.has(err.message) ? err.message : 'CLIENT_COMPATIBILITY_ERROR';
    result.success = false;
  } finally {
    try { if (mods && typeof mods.dispose === 'function') mods.dispose(); } catch {}
    try { if (protector && protector.key) protector.key.fill(0); } catch {}
    process.stdout.write(JSON.stringify(result));
    clearInterval(keepAlive);
  }
}

main();
