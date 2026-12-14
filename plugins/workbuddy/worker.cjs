'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXPIRING_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;

function versionScore(name) {
  const m = String(name).match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]) : -1;
}

function resolveWorkBuddyExe(configuredExePath, searchRoots) {
  const candidates = [];
  if (configuredExePath && typeof configuredExePath === 'string' && configuredExePath.trim()) {
    const p = path.resolve(configuredExePath.trim());
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      if (/WorkBuddy-app\.exe$/i.test(path.basename(p))) {
        return { exePath: p, baseDir: path.dirname(path.dirname(path.dirname(p))), version: path.basename(path.dirname(p)) };
      }
      const base = path.dirname(p);
      const fromBase = findLatestAppExeInBase(base);
      if (fromBase) return fromBase;
      return { exePath: p, baseDir: base, version: 'custom' };
    }
  }

  const roots = Array.isArray(searchRoots) ? searchRoots : [
    process.env.WORKBUDDY_DIR,
    'D:\\AI\\WorkBuddy',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'WorkBuddy') : null,
    process.env.PROGRAMFILES ? path.join(process.env.PROGRAMFILES, 'WorkBuddy') : null
  ].filter(Boolean);

  for (const base of roots) {
    const found = findLatestAppExeInBase(base);
    if (found) candidates.push(found);
  }
  candidates.sort((a, b) => versionScore(b.version) - versionScore(a.version));
  return candidates[0] || null;
}

function findLatestAppExeInBase(baseDir) {
  if (!baseDir || !fs.existsSync(baseDir)) return null;
  const versionsDir = path.join(baseDir, 'versions');
  if (fs.existsSync(versionsDir) && fs.statSync(versionsDir).isDirectory()) {
    const found = [];
    for (const entry of fs.readdirSync(versionsDir)) {
      const appExe = path.join(versionsDir, entry, 'WorkBuddy-app.exe');
      if (fs.existsSync(appExe) && fs.statSync(appExe).isFile()) {
        found.push({ exePath: appExe, baseDir, version: entry, score: versionScore(entry) });
      }
    }
    found.sort((a, b) => b.score - a.score);
    if (found.length) return found[0];
  }
  const direct = path.join(baseDir, 'WorkBuddy-app.exe');
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
    return { exePath: direct, baseDir, version: 'legacy', score: 0 };
  }
  return null;
}

function resolveCcSwitchPath(configuredPath) {
  if (configuredPath && typeof configuredPath === 'string' && configuredPath.trim()) {
    return path.resolve(configuredPath.trim());
  }
  return path.join(os.homedir(), '.cc-switch', 'workbuddy_accounts.json');
}

function resolveWorkerScriptPath(configuredPath, resolvedClient) {
  if (configuredPath && typeof configuredPath === 'string' && configuredPath.trim()) {
    const p = path.resolve(configuredPath.trim());
    return fs.existsSync(p) && fs.statSync(p).isFile() ? p : null;
  }
  if (resolvedClient?.baseDir) {
    const candidate = path.join(resolvedClient.baseDir, 'daily_check_in', 'checkin.cjs');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function readCcSwitchMetadata(ccSwitchPath) {
  if (!ccSwitchPath || !fs.existsSync(ccSwitchPath)) {
    return { exists: false, accounts: [], error: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(ccSwitchPath, 'utf8'));
    const entries = raw && typeof raw.accounts === 'object' && raw.accounts ? Object.entries(raw.accounts) : [];
    const accounts = entries.map(([uid, info]) => ({
      uid: String(uid),
      label: String(info?.nickname || info?.label || `备份账号 ${String(uid).slice(0, 8)}`),
      source: 'ccswitch'
    }));
    return { exists: true, accounts, error: null };
  } catch {
    return { exists: true, accounts: [], error: 'CC_SWITCH_UNREADABLE' };
  }
}

function readLastLocalResult(workerScriptPath) {
  if (!workerScriptPath) return null;
  const lastFile = path.join(path.dirname(workerScriptPath), 'last-result.json');
  if (!fs.existsSync(lastFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(lastFile, 'utf8'));
  } catch {
    return null;
  }
}

function deduplicateAccounts(rawAccounts) {
  const seenUids = new Set();
  const seenKeys = new Set();
  const output = [];
  for (const item of rawAccounts) {
    const uid = item.uid ? String(item.uid) : null;
    if (uid) {
      if (seenUids.has(uid)) continue;
      seenUids.add(uid);
    }
    const id = makeAccountId(item);
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    output.push({ ...item, accountId: id });
  }
  return output;
}

function makeAccountId(item) {
  if (item.uid) {
    const clean = String(item.uid).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48);
    if (clean) return `wb_${clean}`;
  }
  return item.source === 'local' ? 'wb_local' : `wb_${String(item.label || 'account').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32)}`;
}

function classifyAuth(entry, nowMs = Date.now()) {
  const expiresAt = entry.keyExpiresAt || null;
  const expMs = expiresAt ? Date.parse(expiresAt) : NaN;
  const isExpired = Number.isFinite(expMs) && expMs < nowMs;
  const isExpiring = Number.isFinite(expMs) && !isExpired && (expMs - nowMs) <= EXPIRING_THRESHOLD_MS;

  if (entry.error === 'LOGIN_REQUIRED' || entry.error === 'LOGIN_KEY_UNAVAILABLE') {
    return { alive: false, status: isExpired ? 'expired' : 'auth_required', expiresAt, message: isExpired ? '凭据已过期，请重新登录并更新备份' : '登录态失效，请重新登录 WorkBuddy / cc-switch' };
  }
  if (entry.error === 'ACCOUNT_DECRYPT_FAILED' || entry.error === 'KEYBLOB_UNAVAILABLE') {
    return { alive: false, status: 'auth_required', expiresAt, message: '凭据无法在本地解密，请在原客户端重新登录' };
  }
  if (isExpired) {
    return { alive: false, status: 'expired', expiresAt, message: '凭据已过期，请重新登录续期' };
  }
  if (entry.error && !entry.success) {
    return { alive: false, status: 'error', expiresAt, message: describeError(entry.error) };
  }
  if (isExpiring) {
    const daysLeft = Math.max(1, Math.ceil((expMs - nowMs) / 86400000));
    return { alive: true, status: 'expiring', expiresAt, message: `保活正常（凭据约 ${daysLeft} 天后到期）` };
  }
  return { alive: true, status: 'alive', expiresAt, message: '保活正常' };
}

function describeError(code) {
  const map = {
    CLIENT_NOT_FOUND: '找不到 WorkBuddy 客户端目录',
    CLIENT_COMPATIBILITY_ERROR: 'WorkBuddy 客户端版本结构发生变化，需更新本地适配器',
    LOGIN_KEY_UNAVAILABLE: '无法读取本机登录态，请先登录 WorkBuddy',
    LOGIN_REQUIRED: '登录态已失效，请重新登录',
    UNEXPECTED_AUTH_DOMAIN: '账号域名不受支持',
    NETWORK_ERROR: '网络请求失败',
    STATUS_QUERY_FAILED: '查询签到状态失败',
    CHECKIN_NOT_CONFIRMED: '签到领取结果未获服务端确认',
    ACCOUNT_DECRYPT_FAILED: '备份账号凭据无法解密，请在 cc-switch 重新保存',
    KEYBLOB_UNAVAILABLE: '凭据密钥异常，请在 cc-switch 重新保存',
    CC_SWITCH_UNREADABLE: 'cc-switch 备份文件读取失败'
  };
  return map[code] || `执行异常（${code || 'UNKNOWN'}）`;
}

function mapAdapterOutputToEnvelope(req, rawResult, ccMeta, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const skipDone = new Set(req.payload?.skipAlreadyDoneTargets ?? []);
  const rawAccounts = Array.isArray(rawResult?.accounts) ? rawResult.accounts : [];
  const deduped = deduplicateAccounts(rawAccounts);

  const ccError = rawResult?.ccSwitchError || ccMeta?.error || null;
  const accounts = deduped.map((entry) => {
    const auth = classifyAuth(entry, nowMs);
    const doneKey = `${entry.accountId}:daily-checkin`;
    let targetStatus = 'failed';
    let message = describeError(entry.error);

    if (req.operation === 'auth.verify' || req.operation === 'accounts.list' || req.operation === 'auth.configure') {
      return {
        accountId: entry.accountId,
        label: entry.label || 'WorkBuddy 账号',
        source: entry.source || 'external',
        auth,
        targets: []
      };
    }

    if (!auth.alive && (auth.status === 'expired' || auth.status === 'auth_required')) {
      targetStatus = 'auth_required';
      message = auth.message;
    } else if (entry.success) {
      if (skipDone.has(doneKey) && entry.action === 'already_checked_in') {
        targetStatus = 'skipped_done_today';
        message = '本日已签，本次仅确认保活';
      } else if (entry.action === 'claimed') {
        targetStatus = 'claimed';
        message = entry.status?.today_credit != null
          ? `签到成功（+${entry.status.today_credit} 积分，连续 ${entry.status.streak_days ?? 1} 天）`
          : '签到成功';
      } else {
        targetStatus = 'already_signed';
        message = entry.status?.streak_days != null
          ? `今日已签到（连续 ${entry.status.streak_days} 天）`
          : '今日已签到';
      }
    } else if (entry.action === 'activity_inactive') {
      targetStatus = 'not_applicable';
      message = '当前无进行中的签到活动';
    } else if (entry.error === 'CHECKIN_NOT_CONFIRMED') {
      targetStatus = 'unconfirmed';
      message = describeError(entry.error);
    }

    return {
      accountId: entry.accountId,
      label: entry.label || 'WorkBuddy 账号',
      source: entry.source || 'external',
      auth,
      targets: [
        {
          targetId: 'daily-checkin',
          name: '每日签到',
          status: targetStatus,
          retryable: entry.error === 'NETWORK_ERROR' || entry.error === 'STATUS_QUERY_FAILED',
          message,
          details: entry.status ? {
            todayCredit: entry.status.today_credit ?? null,
            streakDays: entry.status.streak_days ?? null,
            totalCredits: entry.status.total_credits ?? null,
            activityName: entry.status.activity_name ?? null
          } : {}
        }
      ]
    };
  });

  const expectedCount = Math.max(accounts.length, ccMeta?.exists && !ccMeta.error ? ccMeta.accounts.length : accounts.length);
  const hasTopError = Boolean(rawResult?.error && accounts.length === 0);
  const complete = !ccError && !hasTopError && accounts.length > 0;
  const warning = ccError
    ? describeError(ccError)
    : hasTopError
      ? describeError(rawResult.error)
      : accounts.length === 0
        ? '未发现可用的 WorkBuddy 账号'
        : null;

  return {
    protocolVersion: 1,
    requestId: req.requestId,
    pluginId: req.pluginId,
    operation: req.operation,
    coverage: {
      complete,
      expectedAccounts: expectedCount,
      reportedAccounts: accounts.length,
      warning
    },
    accounts,
    details: {
      clientVersion: rawResult?.clientDir || null,
      summary: accounts.length ? `已检查 ${accounts.length} 个 WorkBuddy 账号` : (warning || '暂无账号')
    }
  };
}

function runLocalAdapter(exePath, scriptPath, trigger) {
  return new Promise((resolve, reject) => {
    const args = [scriptPath];
    if (trigger === 'scheduled') args.push('--scheduled');
    const child = spawn(exePath, args, {
      cwd: path.dirname(scriptPath),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const chunks = [];
    let total = 0;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('WorkBuddy 本地签到适配器执行超时。'));
    }, 150_000);
    child.stdout.on('data', (chunk) => {
      total += chunk.length;
      if (total <= 512 * 1024) chunks.push(chunk);
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('close', () => {
      clearTimeout(timer);
      const text = Buffer.concat(chunks).toString('utf8').trim();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith('{')) {
          try {
            return resolve(JSON.parse(lines[i]));
          } catch {
            // continue scanning
          }
        }
      }
      reject(new Error('WorkBuddy 本地适配器未输出有效的 JSON 结果。'));
    });
  });
}

async function handle(req, deps = {}) {
  const op = req.operation;
  const config = req.config || {};
  const payload = req.payload || {};

  const mergedExe = payload.exePath !== undefined ? payload.exePath : config.exePath;
  const mergedCc = payload.ccSwitchPath !== undefined ? payload.ccSwitchPath : config.ccSwitchPath;
  const mergedScript = payload.workerScriptPath !== undefined ? payload.workerScriptPath : config.workerScriptPath;

  const client = (deps.resolveClient || resolveWorkBuddyExe)(mergedExe);
  const ccPath = (deps.resolveCcPath || resolveCcSwitchPath)(mergedCc);
  const scriptPath = (deps.resolveScript || resolveWorkerScriptPath)(mergedScript, client);
  if (op === 'data.query') {
    if (payload.routeId !== 'status') throw new Error('Unknown route');
    const last = (deps.readLastResult || readLastLocalResult)(scriptPath);
    const snapshot = mapAdapterOutputToEnvelope(req, last, null, deps);
    const bound = payload.binding?.accountId;
    const numeric = value => Number.isFinite(value) ? value : null;
    const accounts = snapshot.accounts.filter(a => !bound || a.accountId === bound).map((a, i) => {
      const target = a.targets[0];
      const expiry = Date.parse(a.auth.expiresAt);
      return {
        label: `账号 ${i + 1}`,
        checkinStatus: target.status,
        todayCredit: numeric(target.details.todayCredit),
        streakDays: numeric(target.details.streakDays),
        totalCredits: numeric(target.details.totalCredits),
        authStatus: a.auth.status,
        expiresAt: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null
      };
    });
    return {
      protocolVersion: 1, requestId: req.requestId, pluginId: req.pluginId, operation: op,
      coverage: { complete: true, expectedAccounts: 0, reportedAccounts: 0, warning: null },
      accounts: [],
      details: { routeId: 'status', data: accounts.length ? { accounts, complete: snapshot.coverage.complete } : null }
    };
  }

  const ccMeta = (deps.readCcMeta || readCcSwitchMetadata)(ccPath);

  if (op === 'health.check') {
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 0, reportedAccounts: 0, warning: null },
      accounts: [],
      details: {
        clientFound: Boolean(client),
        clientVersion: client?.version || null,
        adapterScriptFound: Boolean(scriptPath),
        ccSwitchFound: ccMeta.exists,
        ccSwitchError: ccMeta.error
      }
    };
  }

  if (op === 'auth.configure' || op === 'accounts.list' || op === 'auth.verify') {
    const last = (deps.readLastResult || readLastLocalResult)(scriptPath);
    const seedAccounts = [];
    if (Array.isArray(last?.accounts) && last.accounts.length) {
      seedAccounts.push(...last.accounts);
    } else {
      seedAccounts.push({ source: 'local', label: '本机账号', uid: null, success: Boolean(client), error: client ? null : 'CLIENT_NOT_FOUND' });
      for (const cc of ccMeta.accounts) {
        seedAccounts.push({ source: 'ccswitch', label: cc.label, uid: cc.uid, success: true, error: null });
      }
    }
    const env = mapAdapterOutputToEnvelope(req, {
      accounts: seedAccounts,
      ccSwitchError: ccMeta.error,
      clientDir: client?.version || null
    }, ccMeta, { nowMs: deps.nowMs });

    if (op === 'auth.configure') {
      env.details.secretToStore = null;
      env.details.maskedSecret = null;
      env.details.pluginConfig = {
        exePath: mergedExe ? String(mergedExe).trim() : (client?.exePath || ''),
        ccSwitchPath: mergedCc ? String(mergedCc).trim() : ccPath,
        workerScriptPath: mergedScript ? String(mergedScript).trim() : (scriptPath || '')
      };
    }
    return env;
  }

  if (op === 'checkin.run') {
    if (!client) {
      return mapAdapterOutputToEnvelope(req, { error: 'CLIENT_NOT_FOUND', accounts: [] }, ccMeta, { nowMs: deps.nowMs });
    }
    if (!scriptPath) {
      return {
        protocolVersion: 1,
        requestId: req.requestId,
        pluginId: req.pluginId,
        operation: op,
        coverage: {
          complete: false,
          expectedAccounts: Math.max(1, (req.accounts || []).length),
          reportedAccounts: 0,
          warning: '未配置本机 WorkBuddy 签到适配器脚本（workerScriptPath），请先在插件账号设置中指定路径。'
        },
        accounts: [],
        details: { code: 'ADAPTER_SCRIPT_REQUIRED' }
      };
    }
    const raw = await (deps.runAdapter || runLocalAdapter)(client.exePath, scriptPath, payload.trigger || 'manual');
    return mapAdapterOutputToEnvelope(req, raw, ccMeta, { nowMs: deps.nowMs });
  }

  throw new Error(`不支持的操作：${op}`);
}

async function main() {
  process.stdin.setEncoding('utf8');
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const req = JSON.parse(raw || '{}');
  const res = await handle(req);
  process.stdout.write(JSON.stringify(res));
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(String(err?.message || err) + '\n');
    process.exit(1);
  });
}

module.exports = {
  handle,
  resolveWorkBuddyExe,
  deduplicateAccounts,
  classifyAuth,
  mapAdapterOutputToEnvelope
};
