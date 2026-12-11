'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { log } = require('./util');

class QuarkError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'QuarkError';
    this.code = code || 'QUARK_ERROR';
  }
}

class QuarkAuthError extends QuarkError {
  constructor(message) {
    super(message, 'QUARK_NOT_LOGGED_IN');
    this.name = 'QuarkAuthError';
  }
}

function findQuarkCli(explicit, options) {
  const opts = options || {};
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.QUARK_DRIVE_CLI) candidates.push(process.env.QUARK_DRIVE_CLI);
  const roots = [
    process.env.QWENWORK_SKILLS_DIR,
    process.env.WORKBUDDY_SKILLS_DIR,
    path.join(os.homedir(), '.qwenworkcn', 'skills'),
    path.join(os.homedir(), '.workbuddy', 'skills'),
    path.join(os.homedir(), '.qoder', 'skills'),
    path.join(os.homedir(), 'skills'),
    path.join(os.tmpdir(), 'quark-skill-probe', 'pkg', 'scripts')
  ].filter(Boolean);
  for (const c of candidates) {
    if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return path.resolve(c);
  }
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const direct = path.join(root, 'scripts', 'quark-drive.cjs');
    if (fs.existsSync(direct)) return path.resolve(direct);
    const found = findFile(root, new Set(['quark-drive.cjs', 'quark-drive.js']), 5);
    if (found) return path.resolve(found);
  }
  throw new QuarkError(
    '未找到官方夸克网盘 CLI（scripts/quark-drive.cjs）。\n' +
    '请先在千问办公「扩展 → 技能」安装官方「夸克网盘」技能（quarkclouddrive），\n' +
    '或设置环境变量 QUARK_DRIVE_CLI 指向该文件。'
  );
}

function findFile(root, names, maxDepth) {
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    if (depth > maxDepth) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      if (ent.isFile() && names.has(ent.name)) return path.join(dir, ent.name);
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === '.cache') continue;
      stack.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
    }
  }
  return null;
}

function sessionArgs(opts) {
  const o = opts || {};
  const sessionInput = o.sessionInput || process.env.QUARK_SESSION_INPUT || process.env.QWENWORK_SESSION_INPUT || 'year-recap';
  const sessionId = o.sessionId || process.env.QUARK_SESSION_ID || process.env.QWENWORK_SESSION_ID || 'year-recap-default';
  return ['--session-input', sessionInput, '--session-id', sessionId];
}

function callQuark(commandArgs, opts) {
  const o = opts || {};
  const cli = o.cli || findQuarkCli(o.quarkCli);
  const args = [cli, ...commandArgs, ...sessionArgs(o)];
  const timeout = o.timeout || 180000;
  const res = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    windowsHide: true,
    env: Object.assign({}, process.env)
  });
  if (res.error) {
    if (res.error.code === 'ETIMEDOUT') throw new QuarkError(`夸克 CLI 执行超时（${timeout}ms）：${commandArgs[0]}`, 'QUARK_TIMEOUT');
    throw new QuarkError(`夸克 CLI 启动失败：${res.error.message}`, 'QUARK_SPAWN_FAILED');
  }
  const text = `${res.stdout || ''}\n${res.stderr || ''}`;
  const messages = parseJsonLines(text);
  const result = extractResult(messages);
  if (result && Number(result.code) === -103) {
    throw new QuarkAuthError(
      '夸克网盘未登录或授权已失效。请先对千问办公说「登录夸克网盘」，让官方夸克网盘技能完成授权，然后重试。\n' +
      '也可以运行：node scripts/main.js quark-login --token <token>（token 不要发到公开聊天里）。'
    );
  }
  if (result && result.code !== undefined && Number(result.code) !== 0) {
    throw new QuarkError(`夸克 CLI 返回错误 ${result.code}: ${result.msg || result.message || '未知错误'}`, `QUARK_CODE_${result.code}`);
  }
  if (res.status !== 0 && !(result && Number(result.code) === 0)) {
    const err = (res.stderr || res.stdout || '').trim();
    throw new QuarkError(`夸克 CLI 执行失败 (exit ${res.status}): ${err.slice(-2000)}`, 'QUARK_EXIT_' + res.status);
  }
  return { cli, text, messages, result };
}

function parseJsonLines(text) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const s = line.trim();
    if (!s.startsWith('{') && !s.startsWith('[')) continue;
    try {
      const value = JSON.parse(s);
      if (Array.isArray(value)) out.push(...value);
      else out.push(value);
    } catch (_) {}
  }
  return out;
}

function extractResult(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.type === 'result') return m;
    if (m && m.code !== undefined && (m.data !== undefined || m.msg !== undefined)) return m;
  }
  return null;
}

function readJsonFileMaybe(file) {
  const text = fs.readFileSync(file, 'utf8');
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return normalizePayload(parsed);
  } catch (_) {}
  const out = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('{') && !s.startsWith('[')) continue;
    try {
      const value = JSON.parse(s);
      out.push(...normalizePayload(value));
    } catch (_) {}
  }
  return out;
}

function normalizePayload(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) out.push(...normalizePayload(item));
    return out;
  }
  if (typeof value !== 'object') return [];
  if (value.fid || value.file_id || value.fileId) return [value];
  if (value.type === 'item' || value.type === 'file') {
    if (value.data) return normalizePayload(value.data);
  }
  if (value.data) {
    const inner = value.data;
    if (Array.isArray(inner) || (inner && (inner.fid || inner.file_id || inner.items || inner.list || inner.files))) {
      return normalizePayload(inner);
    }
  }
  if (value.items) return normalizePayload(value.items);
  if (value.list) return normalizePayload(value.list);
  if (value.files) return normalizePayload(value.files);
  return [];
}

function resolveArtifactPath(filePath, cli) {
  if (!filePath) return null;
  const tries = [];
  if (path.isAbsolute(filePath)) tries.push(filePath);
  else {
    tries.push(path.resolve(process.cwd(), filePath));
    tries.push(path.resolve(path.dirname(cli || '.'), filePath));
    tries.push(path.resolve(path.dirname(cli || '.'), '..', filePath));
  }
  for (const p of tries) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch (_) {}
  }
  return null;
}

function extractItems(payload, cli) {
  const raw = [];
  const messages = (payload && payload.messages) || [];
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.type === 'artifact' && msg.data && (msg.data.file_path || msg.data.filePath)) {
      const file = resolveArtifactPath(msg.data.file_path || msg.data.filePath, cli);
      if (file) raw.push(...readJsonFileMaybe(file));
      continue;
    }
    if (msg.type === 'item' || msg.type === 'file') {
      if (msg.data) raw.push(...normalizePayload(msg.data));
      continue;
    }
    if (msg.type === 'result' && msg.data) raw.push(...normalizePayload(msg.data));
  }
  if (!raw.length && payload && payload.result && payload.result.data) {
    raw.push(...normalizePayload(payload.result.data));
  }
  if (!raw.length && payload && payload.text) {
    for (const line of String(payload.text).split(/\r?\n/)) {
      const s = line.trim();
      if (!s.startsWith('{')) continue;
      try { raw.push(...normalizePayload(JSON.parse(s))); } catch (_) {}
    }
  }
  const byFid = new Map();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const fid = String(item.fid || item.file_id || item.fileId || '');
    if (!fid) continue;
    if (!byFid.has(fid)) byFid.set(fid, item);
  }
  return Array.from(byFid.values()).map(normalizeItem);
}

function normalizeItem(item) {
  const info = item.image_info || item.imageInfo || {};
  let category = item.category;
  if (typeof category === 'string') {
    const map = { folder: 0, dir: 0, video: 1, audio: 2, image: 3, photo: 3, document: 4, doc: 4 };
    category = map[category.toLowerCase()] !== undefined ? map[category.toLowerCase()] : Number(category);
  }
  return {
    fid: String(item.fid || item.file_id || item.fileId || ''),
    filename: String(item.filename || item.file_name || item.name || ''),
    category: category === undefined || category === null || Number.isNaN(Number(category)) ? undefined : Number(category),
    size: Number(item.size || item.file_size || 0),
    l_shot_at: item.l_shot_at !== undefined ? item.l_shot_at : item.lShotAt,
    created_at: item.created_at !== undefined ? item.created_at : item.createdAt,
    updated_at: item.updated_at !== undefined ? item.updated_at : item.updatedAt,
    shoot_device: item.shoot_device || item.shootDevice || '',
    shoot_address: item.shoot_address || item.shootAddress || '',
    image_info: { width: Number(info.width || 0), height: Number(info.height || 0) },
    format_type: item.format_type || item.formatType || '',
    raw: item
  };
}

function getUserInfo(opts) {
  const res = callQuark(['get-user-info'], opts);
  return res.result ? res.result.data : null;
}

function ensureAuth(opts) {
  const info = getUserInfo(opts);
  return info;
}

function listDir(opts, parentFid) {
  const o = Object.assign({}, opts);
  const args = ['browse'];
  if (parentFid !== undefined && parentFid !== null && String(parentFid) !== '') {
    args.push('--parent-fid', String(parentFid));
  }
  args.push('--all');
  let res;
  try {
    res = callQuark(args, o);
  } catch (err) {
    if (parentFid === undefined || parentFid === null || String(parentFid) === '') {
      res = callQuark(['browse', '--parent-fid', '0', '--all'], o);
    } else {
      throw err;
    }
  }
  return extractItems(res, res.cli);
}

function walkDir(opts, rootFid, options) {
  const o = options || {};
  const maxDepth = o.maxDepth === undefined ? 6 : o.maxDepth;
  const maxItems = o.maxItems === undefined ? 50000 : o.maxItems;
  const out = [];
  const stack = [{ fid: rootFid || '', relPath: '', depth: 0 }];
  const seen = new Set();
  while (stack.length) {
    const cur = stack.pop();
    const key = String(cur.fid || '__root__');
    if (seen.has(key)) continue;
    seen.add(key);
    const items = listDir(opts, cur.fid);
    if (o.onProgress) o.onProgress({ folder: cur.relPath || '/', items: items.length, total: out.length });
    for (const item of items) {
      if (item.category === 0) {
        if (cur.depth >= maxDepth) continue;
        const childPath = cur.relPath ? `${cur.relPath}/${item.filename}` : item.filename;
        if (item.filename === '.year-recap-work' || item.filename === 'node_modules') continue;
        stack.push({ fid: item.fid, relPath: childPath, depth: cur.depth + 1 });
      } else {
        out.push(Object.assign({}, item, {
          rel_path: cur.relPath ? `${cur.relPath}/${item.filename}` : item.filename
        }));
        if (out.length > maxItems) {
          throw new QuarkError(`夸克目录文件数超过上限 ${maxItems}，请缩小源目录范围。`, 'QUARK_TOO_MANY_FILES');
        }
      }
    }
  }
  return out;
}

function searchDir(opts, keyword) {
  const variants = [
    ['search', '--keyword', keyword, '--search-type', 'dir'],
    ['search', '--keyword', keyword, '--search-type', 'folder']
  ];
  let lastError = null;
  for (const args of variants) {
    try {
      const res = callQuark(args, opts);
      const items = extractItems(res, res.cli);
      if (items.length) return items;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return [];
}

function assertQuarkPath(text) {
  const t = String(text || '');
  if (/^[A-Za-z]:[\\/]/.test(t) || /Program Files[\\/]Git/i.test(t)) {
    throw new QuarkError(
      '夸克目录路径被 Git Bash 转换成了 Windows 路径。请去掉开头的 /（例如 "queen-my-day-import"），或设置 MSYS_NO_PATHCONV=1。',
      'QUARK_PATH_MSYS'
    );
  }
}

function resolveQuarkDir(opts, pathStr, options) {
  const o = options || {};
  const cliOpts = opts || {};
  let text = String(pathStr || '').trim();
  if (!text) return { fid: o.rootFid || '', path: '' };
  if (text.startsWith('fid:')) return { fid: text.slice(4).trim(), path: '' };
  if (o.pathIsFid) return { fid: text, path: '' };
  assertQuarkPath(text);
  text = text.replace(/\\/g, '/');
  const segments = text.split('/').filter((s) => s && s !== '.');
  let parentFid = o.rootFid || '';
  const resolved = [];
  for (const segment of segments) {
    const items = listDir(cliOpts, parentFid);
    let folder = items.find((x) => x.category === 0 && x.filename === segment);
    if (!folder) folder = items.find((x) => x.category === 0 && x.filename.toLowerCase() === segment.toLowerCase());
    if (!folder) {
      const found = searchDir(cliOpts, segment);
      folder = found.find((x) => x.category === 0 && x.filename === segment) ||
        found.find((x) => x.category === 0 && x.filename.toLowerCase() === segment.toLowerCase());
    }
    if (!folder) {
      const dirs = items.filter((x) => x.category === 0).map((x) => x.filename).slice(0, 30);
      throw new QuarkError(`夸克网盘目录不存在：${resolved.concat(segment).join('/')}\n当前目录下可见文件夹：${dirs.join('、') || '（空）'}`, 'QUARK_PATH_NOT_FOUND');
    }
    parentFid = folder.fid;
    resolved.push(folder.filename);
  }
  return { fid: parentFid, path: resolved.join('/') };
}

function createFolder(opts, name, parentFid) {
  const parent = parentFid === undefined || parentFid === null || String(parentFid) === '' ? '0' : String(parentFid);
  const res = callQuark(['create-folder', '--dir-path', name, '--parent-fid', parent], opts);
  const data = (res.result && res.result.data) || {};
  const fid = findFidDeep(data);
  if (fid) return fid;
  const items = listDir(opts, parentFid);
  const folder = items.find((x) => x.category === 0 && x.filename === name);
  if (folder) return folder.fid;
  throw new QuarkError(`创建夸克文件夹成功但无法解析 fid：${name}`, 'QUARK_FID_MISSING');
}

function findFidDeep(value) {
  if (!value || typeof value !== 'object') return '';
  if (typeof value.fid === 'string' && value.fid) return value.fid;
  if (typeof value.file_id === 'string' && value.file_id) return value.file_id;
  if (typeof value.fileId === 'string' && value.fileId) return value.fileId;
  for (const key of Object.keys(value)) {
    const found = findFidDeep(value[key]);
    if (found) return found;
  }
  return '';
}

function ensureQuarkDir(opts, pathStr, options) {
  const o = options || {};
  let text = String(pathStr || '').trim();
  if (!text) return { fid: o.rootFid || '', path: '' };
  if (text.startsWith('fid:')) return { fid: text.slice(4).trim(), path: '' };
  if (o.pathIsFid) return { fid: text, path: '' };
  assertQuarkPath(text);
  text = text.replace(/\\/g, '/');
  const segments = text.split('/').filter((s) => s && s !== '.');
  let parentFid = o.rootFid || '';
  const resolved = [];
  for (const segment of segments) {
    const items = listDir(opts, parentFid);
    let folder = items.find((x) => x.category === 0 && x.filename === segment);
    if (!folder) folder = items.find((x) => x.category === 0 && x.filename.toLowerCase() === segment.toLowerCase());
    if (!folder) {
      log(`夸克网盘：创建文件夹 ${resolved.concat(segment).join('/')}`);
      const fid = createFolder(opts, segment, parentFid);
      folder = { fid, filename: segment, category: 0 };
    }
    parentFid = folder.fid;
    resolved.push(folder.filename);
  }
  return { fid: parentFid, path: resolved.join('/') };
}

function listShare(opts, options) {
  const o = options || {};
  if (!o.url) throw new QuarkError('缺少分享链接 URL', 'QUARK_SHARE_URL_MISSING');
  const size = 100;
  const files = [];
  const seen = new Set();
  const walk = (pdirFid, relDir, depth) => {
    if (depth > 6) return;
    for (let page = 1; page <= 500; page++) {
      const args = [
        'share-detail', '--url', String(o.url),
        '--page', String(page), '--size', String(size),
        '--pdir-fid', String(pdirFid || '0')
      ];
      if (o.passcode) args.push('--passcode', String(o.passcode));
      const res = callQuark(args, opts);
      const data = (res.result && res.result.data) || {};
      const pageFiles = Array.isArray(data.files) ? data.files : [];
      for (const f of pageFiles) {
        if (!f || !f.fid) continue;
        const isDir = String(f.file_type) === '0';
        if (isDir) {
          const key = `d:${f.fid}`;
          if (seen.has(key)) continue;
          seen.add(key);
          walk(String(f.fid), path.posix.join(relDir, String(f.filename || '')), depth + 1);
        } else {
          const key = `f:${f.fid}`;
          if (seen.has(key)) continue;
          seen.add(key);
          files.push({
            fid: String(f.fid),
            filename: String(f.filename || f.fid),
            relDir: relDir || '',
            size: Number(f.size || 0)
          });
        }
      }
      if (pageFiles.length < size) break;
    }
  };
  walk('0', '', 0);
  return files;
}

function downloadShare(opts, options) {
  const o = options || {};
  if (!o.outputDir) throw new QuarkError('缺少分享下载的本地目录', 'QUARK_SHARE_OUTPUT_MISSING');
  const items = listShare(opts, o);
  if (!items.length) return [];
  const local = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const relSegments = String(item.relDir || '')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..');
    const dir = path.join(o.outputDir, ...relSegments);
    const filename = path.basename(String(item.filename || 'file'));
    if (o.onProgress) o.onProgress(i + 1, items.length, item);
    try {
      local.push(downloadFile(opts, item.fid, dir, filename));
    } catch (err) {
      const e = new QuarkError(
        `分享文件无法直接下载：${filename}（${err.message}）`,
        'QUARK_SHARE_DIRECT_FAILED'
      );
      e.cause = err;
      throw e;
    }
  }
  return local;
}

function saveShare(opts, options) {
  const o = options || {};
  if (!o.url) throw new QuarkError('缺少分享链接 URL', 'QUARK_SHARE_URL_MISSING');
  if (!o.toFid) throw new QuarkError('缺少转存目录 fid', 'QUARK_SHARE_TARGET_MISSING');
  const args = ['saveas', '--url', String(o.url), '--save-all', '--to-pdir-fid', String(o.toFid)];
  if (o.passcode) args.push('--passcode', String(o.passcode));
  return callQuark(args, Object.assign({ timeout: 600000 }, opts));
}

function pickLocalPath(result, outputDir, filename, before) {
  const data = (result && result.result && result.result.data) || {};
  const keys = ['local_path', 'localPath', 'file_path', 'filePath', 'save_path', 'savePath', 'output_path', 'outputPath', 'path'];
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'string' && v) {
      const p = path.isAbsolute(v) ? v : path.resolve(outputDir, v);
      if (fs.existsSync(p)) return p;
    }
  }
  const expected = path.join(outputDir, filename || '');
  if (filename && fs.existsSync(expected)) return expected;
  let entries = [];
  try { entries = fs.readdirSync(outputDir, { withFileTypes: true }); } catch (_) {}
  const fresh = entries
    .filter((e) => e.isFile() && !before.has(e.name))
    .map((e) => path.join(outputDir, e.name));
  if (fresh.length) {
    fresh.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return fresh[0];
  }
  if (filename) {
    const match = entries.find((e) => e.isFile() && (e.name === filename || e.name.includes(path.basename(filename, path.extname(filename)))));
    if (match) return path.join(outputDir, match.name);
  }
  return null;
}

function downloadFile(opts, fid, outputDir, filename) {
  fs.mkdirSync(outputDir, { recursive: true });
  let before = new Set();
  try { before = new Set(fs.readdirSync(outputDir)); } catch (_) {}
  const res = callQuark(['download', '--fid', String(fid), '--output-dir', outputDir, '--overwrite'], Object.assign({ timeout: 600000 }, opts));
  const local = pickLocalPath(res, outputDir, filename, before);
  if (!local) {
    throw new QuarkError(`夸克文件已下载但无法定位本地文件：${filename || fid}`, 'QUARK_DOWNLOAD_PATH_MISSING');
  }
  return local;
}

function uploadFiles(opts, filePaths, parentFid) {
  if (!filePaths || !filePaths.length) throw new QuarkError('没有要上传的文件', 'QUARK_UPLOAD_EMPTY');
  const args = ['upload', ...filePaths.map((p) => path.resolve(p))];
  if (parentFid !== undefined && parentFid !== null && String(parentFid) !== '') {
    args.push('--parent-fid', String(parentFid));
  }
  const res = callQuark(args, Object.assign({ timeout: 600000 }, opts));
  return res.result ? res.result.data : null;
}

function loginWithToken(opts, token) {
  if (!token) throw new QuarkError('缺少 token', 'QUARK_TOKEN_MISSING');
  const res = callQuark(['login', '--token', token], opts);
  return res.result ? res.result.data : null;
}

module.exports = {
  QuarkError,
  QuarkAuthError,
  findQuarkCli,
  callQuark,
  parseJsonLines,
  extractResult,
  extractItems,
  normalizeItem,
  getUserInfo,
  ensureAuth,
  listDir,
  walkDir,
  searchDir,
  resolveQuarkDir,
  ensureQuarkDir,
  createFolder,
  listShare,
  downloadShare,
  saveShare,
  downloadFile,
  uploadFiles,
  loginWithToken
};
