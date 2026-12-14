'use strict';

function extractToken(raw) {
  let text = String(raw ?? '').trim();
  if (!text) return '';
  if (text.startsWith('{') || text.startsWith('"')) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed === 'string') text = parsed.trim();
      else if (typeof parsed?.data?.content === 'string') text = parsed.data.content.trim();
      else if (typeof parsed?.token === 'string') text = parsed.token.trim();
    } catch {
      // keep raw text for validation
    }
  }
  return text;
}

function maskToken(token) {
  if (token.length <= 6) return '***';
  return `${token.slice(0, 3)}***${token.slice(-3)}`;
}

async function handle(req) {
  const op = req.operation;
  const accounts = Array.isArray(req.accounts) ? req.accounts : [];
  const skipDone = new Set(req.payload?.skipAlreadyDoneTargets ?? []);

  if (op === 'health.check') {
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 0, reportedAccounts: 0, warning: null },
      accounts: [],
      details: { runtime: process.version, healthy: true }
    };
  }

  if (op === 'auth.configure') {
    const alias = String(req.payload?.alias ?? '').trim() || '示例账号';
    const token = extractToken(req.payload?.token);
    if (!token || /\s/.test(token)) {
      throw new Error('请输入有效的单行测试令牌或包含 data.content 的 JSON。');
    }
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
      accounts: [
        {
          accountId: req.payload?.accountId || `example-${Date.now().toString(36)}`,
          label: alias,
          source: 'managed',
          auth: { alive: token !== 'demo-expired', status: token === 'demo-expired' ? 'expired' : 'alive', expiresAt: null, message: '配置已校验' },
          targets: []
        }
      ],
      details: {
        secretToStore: token,
        maskedSecret: maskToken(token),
        meta: { mode: token }
      }
    };
  }

  if (op === 'data.query') {
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: accounts.length, reportedAccounts: accounts.length, warning: null },
      accounts: [],
      details: {
        routeId: req.payload?.routeId || 'example-card',
        data: {
          user: { name: accounts[0]?.label || '示例管理员', level: 60 },
          stats: {
            stamina: { cur: 180, max: 240 },
            daily: { cur: 100, max: 100 },
            bp: { cur: 45, max: 60 }
          }
        }
      }
    };
  }

  const reported = [];
  for (const acc of accounts) {
    const token = String(acc.secret ?? acc.meta?.mode ?? 'demo-ok');
    if (token === 'demo-crash') process.exit(2);
    if (token === 'demo-timeout') {
      await new Promise((r) => setTimeout(r, 60_000));
    }
    const isExpired = token === 'demo-expired';
    const is403 = token === 'demo-403';
    const isPartial = token === 'demo-partial';
    const auth = isExpired
      ? { alive: false, status: 'expired', expiresAt: null, message: '模拟登录态已过期' }
      : { alive: true, status: 'alive', expiresAt: null, message: '保活正常' };

    if (op === 'auth.verify') {
      reported.push({ accountId: acc.id, label: acc.label, source: 'managed', auth, targets: [] });
      continue;
    }

    const t1Key = `${acc.id}:daily-main`;
    const t2Key = `${acc.id}:daily-bonus`;
    const targets = [
      {
        targetId: 'daily-main',
        name: '主线签到',
        status: isExpired ? 'auth_required' : is403 ? 'failed' : skipDone.has(t1Key) ? 'skipped_done_today' : 'claimed',
        retryable: false,
        message: isExpired ? '登录已过期' : is403 ? '服务端拒绝（HTTP 403）' : skipDone.has(t1Key) ? '本日已签，本次仅保活' : '签到成功',
        details: isExpired || is403 ? {} : { rewards: ['测试积分 ×100'] }
      },
      {
        targetId: 'daily-bonus',
        name: '附加福利',
        status: isExpired ? 'auth_required' : isPartial ? 'failed' : skipDone.has(t2Key) ? 'skipped_done_today' : 'already_signed',
        retryable: isPartial,
        message: isExpired ? '登录已过期' : isPartial ? '模拟临时网络异常' : skipDone.has(t2Key) ? '本日已签，本次仅保活' : '今日已签到',
        details: {}
      }
    ];
    reported.push({ accountId: acc.id, label: acc.label, source: 'managed', auth, targets });
  }

  return {
    protocolVersion: 1,
    requestId: req.requestId,
    pluginId: req.pluginId,
    operation: op,
    coverage: {
      complete: reported.length === accounts.length,
      expectedAccounts: accounts.length,
      reportedAccounts: reported.length,
      warning: accounts.length === 0 ? '尚未配置任何账号' : null
    },
    accounts: reported,
    details: { offlineMock: true }
  };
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
  process.stderr.write(String(err?.stack || err) + '\n');
  process.exit(1);
});
