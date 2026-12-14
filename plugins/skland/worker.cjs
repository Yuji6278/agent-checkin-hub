'use strict';

const { createHash, createHmac } = require('node:crypto');

const SKLAND_ORIGIN = process.env.SKLAND_API_BASE || 'https://zonai.skland.com';
const HG_ORIGIN = process.env.HYPERGRYPH_API_BASE || 'https://as.hypergryph.com';
const CHECKIN_GAMES = { arknights: '明日方舟', endfield: '终末地' };
const GAMES = { ...CHECKIN_GAMES, exastris: '来自星尘', popucom: '泡姆泡姆' };
const DUPLICATE_RE = /已签到|已经签到|已经签过|请勿重复签到|不可重复签到|不能重复签到/;

class SklandError extends Error {
  constructor(message, { authFailed = false, retryable = false, code = 'SKLAND_ERROR' } = {}) {
    super(message);
    this.authFailed = authFailed;
    this.retryable = retryable;
    this.code = code;
  }
}

function signHeaders(cred, key, reqPath, body = '', endfield = false) {
  const fields = {
    platform: endfield ? '3' : '1',
    timestamp: String(Math.floor(Date.now() / 1000)),
    dId: '',
    vName: endfield ? '1.0.0' : '1.21.0'
  };
  const text = reqPath + body + fields.timestamp + JSON.stringify(fields);
  const mac = createHmac('sha256', key).update(text).digest('hex');
  const sign = createHash('md5').update(mac).digest('hex');
  return { ...fields, cred, sign };
}

function parseCredentialInput(rawInput, preferredKind = 'auto') {
  let kind = preferredKind === 'cred' ? 'cred' : 'token';
  let value = String(rawInput ?? '').trim();
  if (!value) throw new SklandError('凭据内容不能为空。', { code: 'INVALID_INPUT' });

  if (value.length <= 4096 && (kind === 'cred' || preferredKind === 'auto' && /^%7b/i.test(value))) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Literal percent characters do not need decoding.
    }
  }
  if (value.length <= 4096 && /^[{"]/.test(value)) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') {
        value = parsed.trim();
      } else if (parsed && typeof parsed === 'object') {
        if (typeof parsed.data?.content === 'string') {
          kind = 'token';
          value = parsed.data.content.trim();
        } else if (typeof parsed.cred === 'string') {
          kind = 'cred';
          value = parsed.cred.trim();
        } else if (typeof parsed.value === 'string') {
          value = parsed.value.trim();
        } else if (typeof parsed.token === 'string') {
          value = parsed.token.trim();
        } else {
          value = '';
        }
      }
    } catch {
      throw new SklandError('JSON 格式无法解析，请粘贴完整凭证页内容或单行令牌。', { code: 'INVALID_INPUT' });
    }
  }

  if (!value || value.length > 4096 || /\s/.test(value)) {
    throw new SklandError('凭据格式无效，请确认粘贴的是单行令牌或官方凭证 JSON。', { code: 'INVALID_INPUT' });
  }
  return { kind, value };
}

function parseStoredSecret(secret) {
  if (!secret) throw new SklandError('缺少已保存的登录凭据。', { authFailed: true, code: 'NO_SECRET' });
  if (typeof secret === 'string' && secret.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(secret);
      if ((parsed.kind === 'token' || parsed.kind === 'cred') && typeof parsed.value === 'string' && parsed.value) {
        return { kind: parsed.kind, value: parsed.value };
      }
    } catch {
      // fall through
    }
  }
  return { kind: 'token', value: String(secret).trim() };
}

function maskSecret(value) {
  if (!value || value.length <= 8) return '***';
  return `${value.slice(0, 4)}***${value.slice(-4)}`;
}

async function requestJson(origin, reqPath, { method = 'GET', body, headers, stage = '请求森空岛', allow403DuplicateCheck = false } = {}) {
  let response;
  try {
    response = await fetch(origin + reqPath, {
      method,
      body,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'zh-CN',
        ...headers
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new SklandError('暂时无法访问鹰角服务，请检查本机网络。', { retryable: true, code: 'NETWORK_ERROR' });
  }

  if (response.status === 401) {
    throw new SklandError(`${stage}认证失效（HTTP 401），请重新更新登录凭据。`, { authFailed: true, code: 'HTTP_401' });
  }
  if (response.status === 403) {
    if (allow403DuplicateCheck) {
      const payload = await response.json().catch(() => null);
      if (payload && payload.code === 10001 && DUPLICATE_RE.test(String(payload.message ?? payload.msg ?? ''))) {
        return payload;
      }
    }
    throw new SklandError(`${stage}被服务端拒绝（HTTP 403）。`, { authFailed: false, retryable: false, code: 'HTTP_403' });
  }
  if (!response.ok) {
    throw new SklandError(`鹰角服务返回 HTTP ${response.status}。`, {
      retryable: response.status >= 500 || response.status === 429,
      code: `HTTP_${response.status}`
    });
  }

  try {
    return await response.json();
  } catch {
    throw new SklandError('鹰角服务未返回有效的 JSON 数据。', { code: 'INVALID_JSON' });
  }
}

function classifyApiError(stage, payload) {
  const code = payload?.code ?? payload?.status;
  const codeLabel = Number.isInteger(code) ? `（代码 ${code}）` : '';
  const message = String(payload?.message ?? payload?.msg ?? '');
  if (/设备|验证|风控/.test(message)) {
    return new SklandError(`${stage}触发官方设备验证${codeLabel}，请从森空岛官网重新登录或改用 Cred。`, {
      authFailed: true,
      code: 'DEVICE_VERIFY'
    });
  }
  if (/登录|过期|凭证|授权|token|cred/i.test(message)) {
    return new SklandError(`${stage}凭据失效${codeLabel}，请更新本机登录凭据。`, {
      authFailed: true,
      code: 'AUTH_EXPIRED'
    });
  }
  return new SklandError(`${stage}失败${codeLabel}。`, { code: 'API_ERROR' });
}

async function authenticate(kind, value) {
  if (kind === 'cred') {
    const reqPath = '/api/v1/auth/refresh';
    const res = await requestJson(SKLAND_ORIGIN, reqPath, {
      stage: '更新森空岛会话',
      headers: signHeaders(value, '', reqPath, '')
    });
    if (res?.code !== 0 || !res.data?.token) throw classifyApiError('更新森空岛会话', res);
    return { cred: value, key: res.data.token };
  }

  const grant = await requestJson(HG_ORIGIN, '/user/oauth2/v2/grant', {
    method: 'POST',
    stage: '获取鹰角通行证授权',
    body: JSON.stringify({ appCode: '4ca99fa6b56cc2ba', token: value, type: 0 })
  });
  if (grant?.status !== 0 || !grant.data?.code) throw classifyApiError('获取鹰角通行证授权', grant);

  const generated = await requestJson(SKLAND_ORIGIN, '/api/v1/user/auth/generate_cred_by_code', {
    method: 'POST',
    stage: '兑换森空岛会话',
    body: JSON.stringify({ code: grant.data.code, kind: 1 })
  });
  if (generated?.code !== 0 || !generated.data?.cred || !generated.data?.token) {
    throw classifyApiError('兑换森空岛会话', generated);
  }
  return { cred: generated.data.cred, key: generated.data.token };
}

function extractRoles(bindingList) {
  const roles = new Map();
  for (const item of bindingList ?? []) {
    if (!Object.hasOwn(GAMES, item?.appCode)) continue;
    const game = item.appCode;
    for (const binding of item.bindingList ?? []) {
      const channel = String(binding.channelName ?? '');
      if (game === 'arknights') {
        const uid = binding.uid;
        const server = binding.channelMasterId;
        if (uid && server) {
          const targetId = `ark_${uid}_${server}`;
          roles.set(targetId, {
            game,
            gameName: GAMES[game],
            targetId,
            roleId: String(uid),
            channel,
            label: String(binding.nickName || '博士'),
            payload: { uid: String(uid), gameId: String(server) }
          });
        }
      } else if (game === 'endfield') {
        const list = Array.isArray(binding.roles) && binding.roles.length
          ? binding.roles
          : binding.defaultRole ? [binding.defaultRole] : [];
        for (const row of list) {
          if (!row?.roleId || row.serverId == null) continue;
          const roleId = String(row.roleId);
          const serverId = String(row.serverId);
          const roleHeader = `3_${roleId}_${serverId}`;
          const targetId = `endfield_${roleId}_${serverId}`;
          roles.set(targetId, {
            game,
            gameName: GAMES[game],
            targetId,
            roleId,
            serverId,
            roleHeader,
            channel,
            label: String(row.nickname || binding.nickName || '管理员')
          });
        }
      } else {
        const list = Array.isArray(binding.roles) && binding.roles.length ? binding.roles : [binding.defaultRole ?? binding];
        for (const row of list) {
          const id = row?.roleId ?? row?.uid ?? binding.uid;
          if (id == null || id === '') continue;
          const roleId = String(id);
          roles.set([game, roleId, row?.serverId ?? channel].join('_'), {
            game, gameName: GAMES[game], roleId, channel,
            label: String(row?.nickname || row?.nickName || binding.nickName || GAMES[game])
          });
        }
      }
    }
  }
  return [...roles.values()];
}

function roleMeta(kind, roles) {
  return {
    kind,
    roles: roles.filter(r => r.game === 'endfield')
      .map(r => ({ roleId: r.roleId, label: r.label + (r.channel ? ' · ' + r.channel : '') })),
    games: roles.map(({ game: gameKey, gameName, roleId, label, channel }) => ({
      gameKey, gameName, roleId, label, channel, iconUrl: '/api/v1/plugins/skland/assets/' + gameKey + '.png'
    }))
  };
}

async function fetchBindings(session) {
  const reqPath = '/api/v1/game/player/binding';
  const res = await requestJson(SKLAND_ORIGIN, reqPath, {
    stage: '读取绑定角色',
    headers: signHeaders(session.cred, session.key, reqPath, '')
  });
  if (res?.code !== 0 || !Array.isArray(res.data?.list)) {
    throw classifyApiError('读取绑定角色', res);
  }
  return extractRoles(res.data.list);
}

function formatRewards(data) {
  if (!data) return [];
  const awards = Array.isArray(data.awards) && data.awards.length ? data.awards : (data.awardIds ?? []);
  return awards.flatMap((award) => {
    const resource = award?.resource ?? data.resourceInfoMap?.[award?.id ?? award];
    if (!resource?.name) return [];
    return [`${resource.name} ×${award?.count ?? resource.count ?? 1}`];
  });
}

async function signSingleRole(role, session) {
  const isEndfield = role.game === 'endfield';
  const reqPath = isEndfield ? '/api/v1/game/endfield/attendance' : '/api/v1/game/attendance';
  const body = isEndfield ? '' : JSON.stringify(role.payload);
  const headers = signHeaders(session.cred, session.key, reqPath, body, isEndfield);
  if (isEndfield) headers['sk-game-role'] = role.roleHeader;

  const res = await requestJson(SKLAND_ORIGIN, reqPath, {
    method: 'POST',
    stage: `提交${role.gameName}签到`,
    body: body || undefined,
    headers,
    allow403DuplicateCheck: true
  });

  if (res?.code === 0) {
    const rewards = formatRewards(res.data);
    return {
      status: 'claimed',
      retryable: false,
      message: rewards.length ? `签到成功（${rewards.join('、')}）` : '签到成功',
      details: { game: role.gameName, role: role.label, channel: role.channel, rewards }
    };
  }
  if (DUPLICATE_RE.test(String(res?.message ?? res?.msg ?? ''))) {
    return {
      status: 'already_signed',
      retryable: false,
      message: '今日已签到',
      details: { game: role.gameName, role: role.label, channel: role.channel, rewards: [] }
    };
  }
  throw classifyApiError(`${role.gameName}签到`, res);
}

function safeAvatarUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (/^https:\/\//i.test(text)) return text;
  return '';
}

function pickPair(cur, max) {
  const c = Number(cur);
  const m = Number(max);
  if (!Number.isFinite(c) || !Number.isFinite(m) || m <= 0) return null;
  return { cur: Math.max(0, Math.round(c)), max: Math.round(m) };
}

async function queryEndfieldCard(account, binding) {
  const { kind, value } = parseStoredSecret(account.secret);
  const session = await authenticate(kind, value);
  const roles = await fetchBindings(session);
  const endfieldRoles = roles.filter((r) => r.game === 'endfield');
  if (!endfieldRoles.length) {
    throw new SklandError('当前森空岛账号下未找到终末地角色。', { code: 'NO_ENDFIELD_ROLE' });
  }
  const chosen = binding?.roleId
    ? endfieldRoles.find((r) => r.roleId === binding.roleId || r.targetId === binding.roleId)
    : endfieldRoles[0];
  if (!chosen) throw new SklandError('未找到指定的终末地角色。', { code: 'NO_ENDFIELD_ROLE' });

  const reqPath = '/api/v1/game/endfield/card/detail';
  const query = `roleId=${encodeURIComponent(chosen.roleId)}&serverId=${encodeURIComponent(chosen.serverId)}`;
  const headers = signHeaders(session.cred, session.key, reqPath, query, true);
  headers['sk-game-role'] = chosen.roleHeader;

  const res = await requestJson(SKLAND_ORIGIN, `${reqPath}?${query}`, {
    method: 'GET',
    stage: '读取终末地卡片数据',
    headers
  });
  if (res?.code !== 0 || !res.data?.detail) {
    throw classifyApiError('读取终末地卡片数据', res);
  }

  const detail = res.data.detail;
  const base = detail.base || {};
  const dungeon = detail.dungeon || {};
  const daily = detail.dailyMission || {};
  const bp = detail.bpSystem || {};

  const stats = {};
  const stamina = pickPair(dungeon.curStamina, dungeon.maxStamina);
  const dailyStat = pickPair(daily.dailyActivation, daily.maxDailyActivation);
  const bpStat = pickPair(bp.curLevel, bp.maxLevel);
  if (stamina) stats.stamina = stamina;
  if (dailyStat) stats.daily = dailyStat;
  if (bpStat) stats.bp = bpStat;

  const levelNum = Number(base.level);
  const card = {
    user: {
      name: String(base.name || chosen.label || '管理员').trim() || '管理员',
      uid: String(base.roleId || chosen.roleId || ''),
      level: Number.isFinite(levelNum) ? levelNum : null,
      avatarUrl: safeAvatarUrl(base.avatarUrl)
    },
    stats
  };
  return card;
}

async function queryArknightsCard(account, binding) {
  const { kind, value } = parseStoredSecret(account.secret);
  const session = await authenticate(kind, value);
  const roles = await fetchBindings(session);
  const arkRoles = roles.filter((r) => r.game === 'arknights');
  if (!arkRoles.length) {
    throw new SklandError('当前森空岛账号下未找到明日方舟角色。', { code: 'NO_ARKNIGHTS_ROLE' });
  }
  const chosen = (binding?.roleId && arkRoles.find((r) => r.roleId === binding.roleId || r.targetId === binding.roleId))
    || arkRoles[0];

  const reqPath = '/api/v1/game/player/info';
  const query = `uid=${encodeURIComponent(chosen.roleId)}`;
  const headers = signHeaders(session.cred, session.key, reqPath, query, false);
  const res = await requestJson(SKLAND_ORIGIN, `${reqPath}?${query}`, {
    method: 'GET',
    stage: '读取明日方舟卡片数据',
    headers
  });
  if (res?.code !== 0 || !res.data?.status) {
    throw classifyApiError('读取明日方舟卡片数据', res);
  }
  const st = res.data.status;
  const ap = st.ap || {};
  const routine = res.data.routine || {};
  const stats = {};
  const apPair = pickPair(ap.current, ap.max);
  const dailyPair = pickPair(routine.daily?.current, routine.daily?.total);
  const weeklyPair = pickPair(routine.weekly?.current, routine.weekly?.total);
  if (apPair) stats.ap = apPair;
  if (dailyPair) stats.daily = dailyPair;
  if (weeklyPair) stats.weekly = weeklyPair;
  const levelNum = Number(st.level);
  return {
    game: 'arknights',
    user: {
      name: String(st.name || chosen.label || '博士').trim() || '博士',
      uid: String(st.uid || chosen.roleId || ''),
      level: Number.isFinite(levelNum) ? levelNum : null,
      channel: chosen.channel || '',
      avatarUrl: safeAvatarUrl(st.avatar?.url || '')
    },
    stats
  };
}

async function queryBoundGameCard(account, gameKey, binding) {
  const { kind, value } = parseStoredSecret(account.secret);
  const session = await authenticate(kind, value);
  const roles = await fetchBindings(session);
  const matched = roles.filter((r) => r.game === gameKey);
  if (!matched.length) {
    throw new SklandError(`当前森空岛账号下未找到${GAMES[gameKey] || gameKey}角色。`, { code: 'NO_GAME_ROLE' });
  }
  const chosen = (binding?.roleId && matched.find((r) => r.roleId === binding.roleId)) || matched[0];
  return {
    game: gameKey,
    gameName: GAMES[gameKey] || gameKey,
    bound: true,
    user: {
      name: chosen.label || GAMES[gameKey] || gameKey,
      uid: String(chosen.roleId || ''),
      channel: chosen.channel || ''
    }
  };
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
      details: { runtime: process.version, games: Object.values(GAMES) }
    };
  }

  if (op === 'accounts.list') {
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: accounts.length, reportedAccounts: accounts.length, warning: null },
      accounts: accounts.map((acc) => ({
        accountId: acc.id,
        label: acc.label,
        source: 'managed',
        auth: { alive: true, status: 'alive', expiresAt: null, message: '已保存托管凭据' },
        targets: []
      })),
      details: {}
    };
  }

  if (op === 'auth.configure') {
    const alias = String(req.payload?.alias ?? '').trim() || '森空岛账号';
    const { kind, value } = parseCredentialInput(req.payload?.token, req.payload?.kind);
    let roles = [];
    if (!req.payload?.skipRemoteVerify) {
      const session = await authenticate(kind, value);
      roles = await fetchBindings(session);
    }
    const meta = roleMeta(kind, roles);
    const accountId = String(req.payload?.accountId || `skland-${Date.now().toString(36)}`);
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
      accounts: [
        {
          accountId,
          label: alias,
          meta,
          source: 'managed',
          auth: {
            alive: true,
            status: 'alive',
            expiresAt: null,
            message: roles.length ? `已验证并发现 ${roles.length} 个绑定角色` : '凭据格式已校验'
          },
          targets: []
        }
      ],
      details: {
        secretToStore: JSON.stringify({ kind, value }),
        maskedSecret: maskSecret(value),
        meta
      }
    };
  }

  if (op === 'data.query') {
    const routeId = req.payload?.routeId || 'endfield-card';
    const account = accounts[0];
    if (!account) {
      throw new SklandError('尚未配置森空岛账号。', { authFailed: true, code: 'NO_ACCOUNT' });
    }
    let data;
    if (routeId === 'endfield-card') data = await queryEndfieldCard(account, req.payload?.binding || null);
    else if (routeId === 'arknights-card') data = await queryArknightsCard(account, req.payload?.binding || null);
    else if (routeId === 'exastris-card') data = await queryBoundGameCard(account, 'exastris', req.payload?.binding || null);
    else if (routeId === 'popucom-card') data = await queryBoundGameCard(account, 'popucom', req.payload?.binding || null);
    else throw new SklandError(`未知数据路由：${routeId}`, { code: 'UNKNOWN_ROUTE' });
    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
      accounts: [],
      details: { routeId, data }
    };
  }

  if (op === 'auth.verify' || op === 'checkin.run') {
    const reported = [];
    for (const acc of accounts) {
      let session;
      let roles;
      let meta;
      try {
        const { kind, value } = parseStoredSecret(acc.secret);
        session = await authenticate(kind, value);
        roles = await fetchBindings(session);
        meta = roleMeta(kind, roles);
      } catch (err) {
        const authFailed = err instanceof SklandError ? err.authFailed : false;
        const message = err instanceof SklandError ? err.message : '读取森空岛登录态失败。';
        reported.push({
          accountId: acc.id,
          label: acc.label,
          source: 'managed',
          auth: {
            alive: false,
            status: authFailed ? 'auth_required' : 'error',
            expiresAt: null,
            message
          },
          targets: op === 'checkin.run'
            ? Object.entries(CHECKIN_GAMES).map(([gameKey, gameName]) => ({
                targetId: `${gameKey}_unavailable`,
                name: gameName,
                status: authFailed ? 'auth_required' : 'failed',
                retryable: Boolean(err?.retryable),
                message,
                details: {}
              }))
            : []
        });
        continue;
      }

      const auth = {
        alive: true,
        status: 'alive',
        expiresAt: null,
        message: `保活正常（发现 ${roles.length} 个角色）`
      };

      if (op === 'auth.verify') {
        reported.push({ accountId: acc.id, label: acc.label, source: 'managed', meta, auth, targets: [] });
        continue;
      }

      const targets = [];
      let accountAuth = auth;
      for (const [gameKey, gameName] of Object.entries(CHECKIN_GAMES)) {
        const matched = roles.filter((r) => r.game === gameKey);
        if (matched.length === 0) {
          targets.push({
            targetId: `${gameKey}_missing`,
            name: gameName,
            status: 'missing_target',
            retryable: false,
            message: `未找到绑定的${gameName}角色`,
            details: { game: gameName }
          });
          continue;
        }
        for (const role of matched) {
          const doneKey = `${acc.id}:${role.targetId}`;
          const targetLabel = `${role.gameName} · ${role.label}`;
          if (skipDone.has(doneKey)) {
            targets.push({
              targetId: role.targetId,
              name: targetLabel,
              status: 'skipped_done_today',
              retryable: false,
              message: '本日已签，本次仅完成保活',
              details: { game: role.gameName, role: role.label, channel: role.channel }
            });
            continue;
          }
          try {
            const signed = await signSingleRole(role, session);
            targets.push({ targetId: role.targetId, name: targetLabel, ...signed });
          } catch (err) {
            const isAuthErr = err instanceof SklandError && err.authFailed;
            if (isAuthErr) {
              accountAuth = { alive: false, status: 'auth_required', expiresAt: null, message: err.message };
            }
            targets.push({
              targetId: role.targetId,
              name: targetLabel,
              status: isAuthErr ? 'auth_required' : 'failed',
              retryable: Boolean(err?.retryable),
              message: err instanceof SklandError ? err.message : '签到请求异常',
              details: { game: role.gameName, role: role.label, channel: role.channel }
            });
          }
        }
      }
      reported.push({ accountId: acc.id, label: acc.label, source: 'managed', meta, auth: accountAuth, targets });
    }

    return {
      protocolVersion: 1,
      requestId: req.requestId,
      pluginId: req.pluginId,
      operation: op,
      coverage: {
        complete: reported.length === accounts.length && accounts.length > 0,
        expectedAccounts: accounts.length,
        reportedAccounts: reported.length,
        warning: accounts.length === 0 ? '尚未配置森空岛账号' : null
      },
      accounts: reported,
      details: { summary: reported.length ? `已检查 ${reported.length} 个森空岛账号` : '暂无账号' }
    };
  }

  throw new SklandError(`不支持的操作：${op}`, { code: 'UNSUPPORTED_OPERATION' });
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

module.exports = { handle, parseCredentialInput, signHeaders, extractRoles, queryEndfieldCard };
