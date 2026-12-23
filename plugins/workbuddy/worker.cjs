'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXPIRING_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
const ELECTRON_RUNNER = path.join(__dirname, 'electron-runner.cjs');

function versionScore(name) {
  const m = String(name).match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]) : -1;
}

function findLatestAppExeInBase(baseDir) {
  if (!baseDir || !fs.existsSync(baseDir)) return null;
  const versionsDir = path.join(baseDir, 'versions');
  if (fs.existsSync(versionsDir) && fs.statSync(versionsDir).isDirectory()) {
    const found = [];
    for (const entry of fs.readdirSync(versionsDir)) {
      const appExe = path.join(versionsDir, entry, 'WorkBuddy-app.exe');
      if (fs.existsSync(appExe) && fs.statSync(appExe).isFile()) {
        found.push({ exePath: appExe, clientDir: path.dirname(appExe), baseDir, version: entry, score: versionScore(entry) });
      }
    }
    found.sort((a, b) => b.score - a.score);
    if (found.length) return found[0];
  }
  const direct = path.join(baseDir, 'WorkBuddy-app.exe');
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
    return { exePath: direct, clientDir: baseDir, baseDir, version: 'legacy', score: 0 };
  }
  return null;
}

function resolveWorkBuddyExe(configuredExePath) {
  if (configuredExePath && typeof configuredExePath === 'string' && configuredExePath.trim()) {
    const p = path.resolve(configuredExePath.trim());
    if (fs.existsSync(p)) {
      if (fs.statSync(p).isDirectory()) {
        const fromDir = findLatestAppExeInBase(p);
        if (fromDir) return fromDir;
      } else if (/WorkBuddy-app\.exe$/i.test(path.basename(p))) {
        return { exePath: p, clientDir: path.dirname(p), baseDir: path.dirname(path.dirname(path.dirname(p))), version: path.basename(path.dirname(p)) };
      } else {
        const base = path.dirname(p);
        const fromBase = findLatestAppExeInBase(base);
        if (fromBase) return fromBase;
        return { exePath: p, clientDir: base, baseDir: base, version: 'custom' };
      }
    }
  }

  const roots = [
    process.env.WORKBUDDY_DIR,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'WorkBuddy') : null,
    process.env.PROGRAMFILES ? path.join(process.env.PROGRAMFILES, 'WorkBuddy') : null
  ].filter(Boolean);

  const candidates = [];
  for (const base of roots) {
    const found = findLatestAppExeInBase(base);
    if (found) candidates.push(found);
  }
  candidates.sort((a, b) => versionScore(b.version) - versionScore(a.version));
  return candidates[0] || null;
}

function resolveCcSwitchPath(configuredPath) {
  if (configuredPath && typeof configuredPath === 'string' && configuredPath.trim()) {
    const p = path.resolve(configuredPath.trim());
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      return path.join(p, 'workbuddy_accounts.json');
    }
    return p;
  }
  return path.join(os.homedir(), '.cc-switch', 'workbuddy_accounts.json');
}

function makeAccountId(item) {
  if (item.uid) {
    const clean = String(item.uid).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48);
    if (clean) return `wb_${clean}`;
  }
  return item.source === 'local' ? 'wb_local' : `wb_${String(item.label || 'acc').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32)}`;
}

function describeError(code) {
  const map = {
    CLIENT_NOT_FOUND: '找不到 WorkBuddy 客户端目录',
    CLIENT_COMPATIBILITY_ERROR: 'WorkBuddy 客户端版本结构已变化，需更新插件适配',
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
  if (isExpired) return { alive: false, status: 'expired', expiresAt, message: '凭据已过期，请重新登录续期' };
  if (entry.error && !entry.success) return { alive: false, status: 'error', expiresAt, message: describeError(entry.error) };
  if (isExpiring) {
    const daysLeft = Math.max(1, Math.ceil((expMs - nowMs) / 86400000));
    return { alive: true, status: 'expiring', expiresAt, message: `保活正常（凭据约 ${daysLeft} 天后到期）` };
  }
  return { alive: true, status: 'alive', expiresAt, message: '保活正常' };
}

function runElectronWorker(client, ccSwitchPath, { verifyOnly = false, skipDone = [] } = {}) {
  return new Promise((resolve, reject) => {
    const args = [ELECTRON_RUNNER, '--client-dir', client.clientDir];
    if (ccSwitchPath) args.push('--cc-switch-path', ccSwitchPath);
    if (verifyOnly) args.push('--verify-only');
    if (skipDone.length) args.push('--skip-done', skipDone.join(','));

    const child = spawn(client.exePath, args, {
      cwd: __dirname,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const chunks = [];
    let total = 0;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('WorkBuddy 客户端执行超时'));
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
          try { return resolve(JSON.parse(lines[i])); } catch {}
        }
      }
      reject(new Error('WorkBuddy 子进程未输出有效 JSON 结果'));
    });
  });
}

function saveSanitizedCache(dataDir, rawResult) {
  if (!dataDir) return;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const safe = {
      time: rawResult.time || new Date().toISOString(),
      clientVersion: rawResult.clientDir || null,
      accounts: (rawResult.accounts || []).map((a) => ({
        accountId: makeAccountId(a),
        label: a.label || 'WorkBuddy 账号',
        source: a.source || 'external',
        checkedIn: Boolean(a.status?.today_checked_in),
        todayCredit: a.status?.today_credit ?? null,
        streakDays: a.status?.streak_days ?? null,
        totalCredits: a.status?.total_credits ?? null,
        expiresAt: a.keyExpiresAt || null,
        alive: !a.error || a.success
      }))
    };
    fs.writeFileSync(path.join(dataDir, 'last-status.json'), JSON.stringify(safe, null, 2), 'utf8');
  } catch {}
}

function readSanitizedCache(dataDir) {
  if (!dataDir) return null;
  const file = path.join(dataDir, 'last-status.json');
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function mapToEnvelope(req, rawResult) {
  const skipDone = new Set(req.payload?.skipAlreadyDoneTargets ?? []);
  const rawAccounts = Array.isArray(rawResult?.accounts) ? rawResult.accounts : [];
  const ccError = rawResult?.ccSwitchError || null;
  const accounts = rawAccounts.map((entry) => {
    const accountId = makeAccountId(entry);
    const auth = classifyAuth(entry);
    if (req.operation === 'auth.verify' || req.operation === 'accounts.list' || req.operation === 'auth.configure') {
      return {
        accountId,
        label: entry.label || 'WorkBuddy 账号',
        source: entry.source || 'external',
        auth,
        targets: []
      };
    }

    const doneKey = `${accountId}:daily-checkin`;
    let status = 'failed';
    let message = describeError(entry.error);
    if (!auth.alive && (auth.status === 'expired' || auth.status === 'auth_required')) {
      status = 'auth_required';
      message = auth.message;
    } else if (entry.success) {
      if (skipDone.has(doneKey) && entry.action === 'already_checked_in') {
        status = 'skipped_done_today';
        message = '本日已签，本次仅确认保活';
      } else if (entry.action === 'claimed') {
        status = 'claimed';
        message = entry.status?.today_credit != null
          ? `签到成功（+${entry.status.today_credit} 积分，连续 ${entry.status.streak_days ?? 1} 天）`
          : '签到成功';
      } else {
        status = 'already_signed';
        message = entry.status?.streak_days != null
          ? `今日已签到（连续 ${entry.status.streak_days} 天）`
          : '今日已签到';
      }
    } else if (entry.action === 'activity_inactive') {
      status = 'not_applicable';
      message = '当前无进行中的签到活动';
    } else if (entry.error === 'CHECKIN_NOT_CONFIRMED') {
      status = 'unconfirmed';
      message = describeError(entry.error);
    }

    return {
      accountId,
      label: entry.label || 'WorkBuddy 账号',
      source: entry.source || 'external',
      auth,
      targets: [
        {
          targetId: 'daily-checkin',
          name: '每日签到',
          status,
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
      expectedAccounts: accounts.length,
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

async function handle(req) {
  const op = req.operation;
  const config = req.config || {};
  const payload = req.payload || {};
  const mergedExe = payload.exePath !== undefined ? payload.exePath : config.exePath;
  const mergedCc = payload.ccSwitchPath !== undefined ? payload.ccSwitchPath : config.ccSwitchPath;

  const client = resolveWorkBuddyExe(mergedExe);
  const ccPath = resolveCcSwitchPath(mergedCc);
  const ccExists = Boolean(ccPath && fs.existsSync(ccPath) && fs.statSync(ccPath).isFile());

  if (op === 'health.check') {
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 0, reportedAccounts: 0, warning: null },
      accounts: [],
      details: {
        detectedPaths: {
          exePath: client?.exePath || '',
          ccSwitchPath: ccExists ? ccPath : ''
        },
        clientFound: Boolean(client),
        clientVersion: client?.version || null,
        ccSwitchFound: ccExists
      }
    };
  }

  if (op === 'data.query') {
    const cached = readSanitizedCache(req.dataDir);
    if (!cached) {
      throw new Error('尚无 WorkBuddy 状态快照，请先执行一次验活或签到。');
    }
    const targetAccId = req.payload?.binding?.accountId || req.accounts?.[0]?.id || null;
    const data = targetAccId
      ? (cached.accounts.find((a) => a.accountId === targetAccId) || null)
      : cached;
    if (!data) throw new Error('指定 WorkBuddy 账号暂无状态快照。');
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
      accounts: [],
      details: { routeId: req.payload?.routeId || 'workbuddy-status', data }
    };
  }

  if (!client) {
    return mapToEnvelope(req, { error: 'CLIENT_NOT_FOUND', accounts: [] });
  }

  const verifyOnly = op === 'auth.configure' || op === 'auth.verify' || op === 'accounts.list';
  const raw = await runElectronWorker(client, ccExists ? ccPath : '', {
    verifyOnly,
    skipDone: Array.isArray(payload.skipAlreadyDoneTargets) ? payload.skipAlreadyDoneTargets : []
  });
  saveSanitizedCache(req.dataDir, raw);
  const env = mapToEnvelope(req, raw);
  if (op === 'auth.configure') {
    env.details.secretToStore = null;
    env.details.maskedSecret = null;
    env.details.pluginConfig = {
      exePath: mergedExe ? String(mergedExe).trim() : (client.exePath || ''),
      ccSwitchPath: mergedCc ? String(mergedCc).trim() : (ccExists ? ccPath : '')
    };
  }
  return env;
}

async function main() {
  process.stdin.setEncoding('utf8');
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const req = JSON.parse(raw || '{}');
  const res = await handle(req);
  process.stdout.write(JSON.stringify(res));
}

main().catch((err) => {
  process.stderr.write(String(err?.message || err) + '\n');
  process.exit(1);
});
