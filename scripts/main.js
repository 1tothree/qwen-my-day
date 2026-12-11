#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('./util');
const scanMod = require('./scan');
const selectMod = require('./select');
const renderMod = require('./render');
const quarkMod = require('./quark');
const { readMeta } = require('./exif');

function usage() {
  console.log(`年度高光回顾 Skill（qwenwork / quark year recap）

用法：
  node scripts/main.js <命令> [参数]

命令：
  probe                 检查 Node / ffmpeg / 字体 / 夸克 CLI 环境
  probe-image           生成一张图片显示测试卡（验证千问 App 能否展示技能生成的图片）
  scan                  只扫描素材，输出 scan.json
  select                评分并选片，输出 selection.json / storyboard.html
  render                按 selection.json 渲染 30 秒 2:3（1080x1620）成片
  run                   扫描 → 选片 →（夸克素材下载）→ 渲染 →（可选上传）
  quark-login           用 token 登录夸克（也可先在官方夸克技能里授权）
  quark-browse          查看夸克目录
  quark-upload          上传文件到夸克目录

通用参数：
  --src <本地目录>              本地素材目录
  --src-quark <夸克路径>        夸克源目录，例如 /照片/夸克眼镜
  --src-quark-fid <fid>         直接指定夸克源目录 fid
  --src-share <url>             夸克分享链接：直接下载到本地工作目录，不转存网盘
  --share-passcode <code>       分享链接提取码
  --share-save-dir <path>       仅在直接下载失败、同意先转存时使用：空目录（不要写开头的 /）
  --share-save-fid <fid>        仅在直接下载失败、同意先转存时使用：目标目录 fid
                                不指定来源时默认只扫「我的备份/来自：Quark Glasses * 备份」，不碰其他备份
  --quark-root-fid <fid>        夸克路径解析的根 fid（默认为网盘根目录）
  --quark-cli <path>            官方 quark-drive.cjs 路径
  --start <YYYY-MM-DD>          开始日期（默认：向前 12 个月）
  --end <YYYY-MM-DD>            结束日期（默认：今天，含当天）
  --months <n>                  未指定 --start 时，向前推 n 个月（默认 12）
  --device-mode quark|strict|any 设备过滤：默认 quark（EXIF 型号优先，分辨率兜底）
  --device-res 4032x3024,...    无 EXIF 时的分辨率白名单
  --keep-screenshots            不排除截图/视频快照
  --target-shots <n|auto>       目标镜头数（默认 auto：按主题、时长和可用小时自适应）
  --theme <name>                主题：day=一天时间线（默认）；其他名称按普通主题处理，放宽每小时覆盖
  --shot-duration <sec>         单张镜头节奏（默认 1.2s，约 4 声秒表滴答）
  --coverage-start <hour>       全天候覆盖起始小时（默认 6）
  --coverage-end <hour>         全天候覆盖结束小时（默认 24）
  --coverage-policy warn|strict 缺时段时警告或直接失败（默认 warn）
  --coverage-mode hour|off      hour=先每小时一张；off=按主题自由选片
  --pick 1,3,5-8                用户指定主选（编号来自 scan/select 列表）
  --candidates-limit <n|all>    候选清单每小时的展示数量（默认 all，展示全部）
  --order clock|date            成片顺序：clock=最早时间点开头、0 点收尾；date=按完整日期（默认 clock）
  --skip-score                  跳过 ffmpeg 画质评分，用尺寸/文件大小评分
  --out-dir <dir>               工作产物目录（scan/selection/storyboard）
  --out-local <dir|file.mp4>    成片输出到本地（仅 PC/本地执行有效）
  --out-quark <夸克路径>         成片上传到夸克目录（PC 和手机端都可用）
  --out-quark-fid <fid>         成片上传到指定夸克 fid
  --out-file <file.mp4>         直接指定成片路径
  --music <file>                BGM 文件（用户自备）
  --no-music                    不加 BGM
  --bgm-volume <0-2>            BGM 音量（默认 0.8）
  --sfx <file|auto|off>         叠加音效；auto=内置自制秒表滴答声（默认 off）
  --sfx-volume <0-2>            音效音量（默认 0.45）
  --duration <sec>              成片时长（默认 30；配合 --cuts 时表示成片总长）
  --cuts <s1,s2,...>            按指定切镜时刻卡点（升序秒数，数量=镜头数-1）
  --width <px> --height <px>    画幅（默认 1080x1620，2:3 竖屏）
  --fit blur|crop               2:3 画幅填充：blur=模糊背景（默认）；crop=直接裁切
  --watermark both|left|off     水印：both=左下角 Logo + 右下角文字（默认）；left=仅左下角；off=关闭
  --watermark-left <png>        自定义左下角水印图片（默认内置圆环 Logo）
  --watermark-right <png>       自定义右下角水印图片（默认内置 Quark Glasses 文字）
  --watermark-scale <n>         水印基准比例（默认 0.075，范围 0.03~0.35；按成片宽度换算）
  --watermark-margin <px>       水印与画面边缘的距离（默认 24 像素）
  --watermark-opacity <n>       水印透明度（默认 0.9，范围 0.05~1.0）
  --motion none|push|pull|punch|theme|auto  运镜：none=固定机位（默认）；push/pull=统一慢推/慢拉；punch=切点冲击；theme=跟随主题；auto=旧版 5 种交替
  --fps <n>                     帧率（默认 30）
  --xfade <sec>                 交叉溶解时长（默认 0.25）
  --timestamp clock|hour|minute|second|off  时间戳精度（默认 clock：仅整点、无日期）
  --timestamp-pos left|right    时间戳位置（默认 left 左上角）
  --font <ttf/ttc>              时间戳字体
  --overwrite                   覆盖同名成片
  --keep-work                   保留渲染工作目录
  --dry-run                     只扫描/选片，不渲染
  --json                        以 JSON 输出结果摘要
  --verbose                     输出更多日志

示例：
  node scripts/main.js probe
  node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \\
    --music "<BGM文件>" --out-local "<输出目录>"
  node scripts/main.js run --src-quark "照片/夸克眼镜" --start 2025-12-11 --end 2026-12-11 \\
    --music "<BGM文件>" --out-local "<输出目录>" --out-quark "年度回顾"
`);
}

function parseDeviceRes(value) {
  if (!value) return undefined;
  return String(value).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

function parseCandidatesLimit(value) {
  if (value === undefined || value === null || value === '' || value === 'all') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error('--candidates-limit 应为非负整数或 all');
  return Math.floor(n);
}

function parseCuts(value) {
  if (!value) return undefined;
  const cuts = String(value).split(/[,\s]+/).filter(Boolean).map(Number);
  if (!cuts.length) throw new Error('--cuts 格式应为升序秒数，如 0.6,1.8,3.0');
  for (let i = 0; i < cuts.length; i++) {
    if (!Number.isFinite(cuts[i]) || cuts[i] <= 0) throw new Error('--cuts 的切镜时刻必须是正数（秒）');
    if (i > 0 && cuts[i] <= cuts[i - 1]) throw new Error('--cuts 的切镜时刻必须严格升序');
  }
  return cuts;
}

function resolveTheme(args) {
  const raw = String(args.theme || 'day').trim().toLowerCase();
  if (!raw) return 'day';
  const dayAliases = ['day', 'clean-my-day', 'clean my day', 'queen-my-day', 'queen my day', '一天', '我的一天'];
  return dayAliases.includes(raw) ? 'day' : raw;
}

const MOTION_PRESETS = ['none', 'push', 'pull', 'punch', 'auto'];

function motionForTheme(theme) {
  const t = String(theme || 'day').toLowerCase();
  if (t === 'day') return 'none';
  if (/(动感|快节奏|运动|体育|fast|action|sport)/.test(t)) return 'punch';
  if (/(慢节奏|治愈|舒缓|slow|calm)/.test(t)) return 'push';
  return 'push';
}

function resolveMotion(args, theme) {
  const raw = String(args.motion || 'none').trim().toLowerCase();
  if (MOTION_PRESETS.includes(raw)) return raw;
  if (raw === 'theme') return motionForTheme(theme);
  return 'none';
}

function countActiveHours(candidates, startHour, endHour) {
  const hours = new Set();
  for (const rec of candidates) {
    const h = new Date(rec.capturedMs).getHours();
    if (h >= startHour && h < endHour) hours.add(h);
  }
  return hours.size;
}

function resolveShotPlan(args, candidates) {
  const xfade = Math.max(0.1, Number(args.xfade || 0.25));
  let shotSec = Number(args['shot-duration'] || 1.2);
  if (!Number.isFinite(shotSec) || shotSec <= 0) shotSec = 1.2;
  const theme = resolveTheme(args);
  const startHour = args['coverage-start'] !== undefined ? Number(args['coverage-start']) : 6;
  const endHour = args['coverage-end'] !== undefined ? Number(args['coverage-end']) : 24;
  const rawDuration = args.duration !== undefined ? Number(args.duration) : null;
  const explicitDuration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
  const desiredDuration = explicitDuration || 30;
  const rawTarget = args['target-shots'];
  const explicitTarget = rawTarget !== undefined && String(rawTarget).toLowerCase() !== 'auto'
    ? Math.round(Number(rawTarget)) : null;
  let target;
  if (explicitTarget && explicitTarget > 0) {
    target = explicitTarget;
  } else if (theme === 'day') {
    target = Math.max(countActiveHours(candidates, startHour, endHour), Math.round(desiredDuration / shotSec), 1);
  } else {
    target = Math.max(1, Math.round(desiredDuration / shotSec));
  }
  target = Math.min(target, Math.max(1, candidates.length), 60);
  const duration = explicitDuration || target * shotSec + xfade;
  return {
    theme,
    targetShots: target,
    duration: Math.round(duration * 1000) / 1000,
    shotSec,
    motion: resolveMotion(args, theme),
    coverageMode: args['coverage-mode'] || (theme === 'day' ? 'hour' : 'off')
  };
}

function quarkOpts(args) {
  return {
    quarkCli: args['quark-cli'],
    sessionInput: args['quark-session-input'],
    sessionId: args['quark-session-id']
  };
}

function resolveRange(args) {
  const now = new Date();
  let end;
  if (args.end) end = util.parseLocalDate(args.end, true);
  else end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (!end) throw new Error('--end 格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm');
  let start;
  if (args.start) start = util.parseLocalDate(args.start, false);
  else {
    const months = args.months !== undefined ? Number(args.months) : 12;
    if (!Number.isFinite(months) || months <= 0) throw new Error('--months 必须是正数');
    start = util.addMonths(new Date(end.getFullYear(), end.getMonth(), end.getDate()), -months);
    start.setHours(0, 0, 0, 0);
  }
  if (!start) throw new Error('--start 格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm');
  if (start.getTime() > end.getTime()) throw new Error('--start 不能晚于 --end');
  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    start,
    end
  };
}

function getOutDir(args) {
  if (args['out-file']) return path.dirname(path.resolve(args['out-file']));
  if (args['out-dir']) return path.resolve(args['out-dir']);
  if (args['out-local']) {
    const p = path.resolve(args['out-local']);
    if (/\.mp4$/i.test(p)) return path.dirname(p);
    return p;
  }
  const envNames = ['YEAR_RECAP_OUT_DIR', 'QWENWORK_SESSION_DIR', 'QWENWORK_WORKSPACE', 'WORKSPACE_DIR'];
  for (const name of envNames) {
    if (process.env[name]) return path.resolve(process.env[name]);
  }
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return path.join(os.homedir(), 'Videos', 'year-recap');
  }
  return path.resolve('output');
}

function resolveOutFile(args, outDir) {
  if (args['out-file']) return path.resolve(args['out-file']);
  const name = args['out-name'] || 'year-recap.mp4';
  if (args['out-local']) {
    const p = path.resolve(args['out-local']);
    if (/\.mp4$/i.test(p)) return p;
    return path.join(p, name);
  }
  return path.join(outDir, name);
}

function resolveMusic(args) {
  if (args['no-music']) return '';
  if (!args.music) {
    throw new Error('请用 --music 指定用户提供的 BGM；如果不要音乐，请加 --no-music。');
  }
  const music = path.resolve(args.music);
  if (!fs.existsSync(music)) throw new Error(`BGM 文件不存在：${music}`);
  return music;
}

function resolveSfx(args) {
  const value = args.sfx;
  if (!value || value === 'off') return '';
  if (value === 'auto') return 'auto';
  const sfx = path.resolve(value);
  if (!fs.existsSync(sfx)) throw new Error(`音效文件不存在：${sfx}`);
  return sfx;
}

function scanOptions(args, range, outDir) {
  return {
    startMs: range.startMs,
    endMs: range.endMs,
    deviceMode: args['device-mode'] || 'quark',
    deviceRes: parseDeviceRes(args['device-res']),
    excludeScreenshots: !args['keep-screenshots'],
    timestampMode: args.timestamp || 'clock',
    excludeRoots: [outDir]
  };
}

function quarkWalkOptions(args) {
  return {
    maxDepth: Number(args['quark-max-depth'] || 6),
    maxItems: Number(args['quark-max-items'] || 50000),
    onProgress: (p) => {
      if (args.verbose && (p.total < 200 || p.total % 100 < p.items)) {
        util.log(`夸克遍历：${p.folder}（本层 ${p.items}，累计 ${p.total}）`);
      }
    }
  };
}

function findGlassesBackups(q) {
  const rootItems = quarkMod.listDir(q, '');
  const backup = rootItems.find((x) => x.filename === '我的备份') ||
    rootItems.find((x) => x.filename.includes('我的备份'));
  if (!backup) {
    throw new Error('夸克网盘未找到「我的备份」目录，请用 --src-quark 指定素材目录');
  }
  const children = quarkMod.listDir(q, backup.fid);
  const glasses = children.filter((x) => (x.category === 0 || x.category === undefined) && /quark\s*glasses/i.test(x.filename));
  if (!glasses.length) {
    throw new Error('「我的备份」下未找到「来自：Quark Glasses … 备份」目录，请用 --src-quark 指定素材目录');
  }
  return glasses;
}

const SHARE_SAVE_HINT = '直接下载失败且你同意先转存时，才用 --share-save-dir 指定一个空的夸克目录，例如 "我的备份/queen-my-day-import"（不要写开头的斜杠，Git Bash 会把它转换成 Windows 路径）；技能只往这里转存，不会删除你的文件。';

function redactShareUrl(url) {
  const text = util.redactSensitive(String(url || ''));
  const idx = text.indexOf('?');
  if (idx < 0) return text;
  const hash = text.indexOf('#', idx);
  return text.slice(0, idx) + '?***' + (hash >= 0 ? text.slice(hash) : '');
}

function shareWorkDir(args) {
  const base = path.join(getOutDir(args), '.year-recap-work', 'share-src');
  util.ensureDir(base);
  // 清掉上一次分享下载的残留，避免旧照片混入本次扫描
  for (const name of fs.readdirSync(base)) {
    if (/^run-/.test(name)) util.rmrf(path.join(base, name));
  }
  const dir = path.join(base, `run-${Date.now()}`);
  util.ensureDir(dir);
  return dir;
}

function importShare(args) {
  const url = String(args['src-share'] || '').trim();
  if (!url) return;
  if (args.src || args['src-quark'] || args['src-quark-fid']) {
    throw new Error('--src-share 不能与 --src / --src-quark / --src-quark-fid 同时使用');
  }
  const q = quarkOpts(args);
  quarkMod.ensureAuth(q);
  const workDir = shareWorkDir(args);
  util.log(`从分享链接直接下载素材到本地（不转存网盘）：${redactShareUrl(url)}`);
  try {
    const files = quarkMod.downloadShare(q, {
      url,
      passcode: args['share-passcode'],
      outputDir: workDir,
      onProgress: (i, total, item) => util.log(`下载分享素材 ${i}/${total}：${item.filename}`)
    });
    if (!files.length) {
      throw new Error('分享链接里没有可下载的文件。请确认链接有效、提取码正确，且分享内容不是空目录。');
    }
    util.log(`已下载 ${files.length} 个文件到本地：${workDir}`);
    args.src = workDir;
    delete args['src-share'];
    return;
  } catch (err) {
    const saveFid = String(args['share-save-fid'] || '').trim();
    const saveDir = String(args['share-save-dir'] || '').trim();
    if (!saveFid && !saveDir) {
      throw new Error(
        `${err.message}\n如果这条分享来自其他账号、官方 CLI 不允许直接下载，可以加 --share-save-dir <空目录> 允许先转存再取材；或者让对方直接把照片发给你。`
      );
    }
    util.log(`直接下载失败，改用转存目录：${err.message}`);
  }

  const saveFid = String(args['share-save-fid'] || '').trim();
  const saveDir = String(args['share-save-dir'] || '').trim();
  let dir;
  if (saveFid) dir = { fid: saveFid.replace(/^fid:/i, ''), path: '' };
  else dir = quarkMod.ensureQuarkDir(q, saveDir, { rootFid: args['quark-root-fid'] });
  const existing = quarkMod.listDir(q, dir.fid);
  if (existing.length) {
    const label = saveDir || `fid:${dir.fid}`;
    throw new Error(`转存目录不是空的（${existing.length} 项）：${label}。${SHARE_SAVE_HINT} 若已转存过，可直接改用 --src-quark-fid ${dir.fid} 取材。`);
  }
  util.log(`转存分享链接到夸克目录：${saveDir || `fid:${dir.fid}`}`);
  try {
    quarkMod.saveShare(q, { url, passcode: args['share-passcode'], toFid: dir.fid });
  } catch (err) {
    if (/41017|禁止转存自己的分享/.test(`${err.code || ''} ${err.message || ''}`)) {
      throw new Error(
        '夸克不允许转存你自己分享的链接。直接下载通常可用，请去掉 --share-save-dir 重试；素材本来就在你的网盘里时，也可以直接用 --src-quark "<目录>" 或 --src-quark-fid <fid> 取材。'
      );
    }
    throw err;
  }
  const items = quarkMod.listDir(q, dir.fid);
  if (!items.length) {
    throw new Error(`分享转存后目录仍为空：${saveDir || `fid:${dir.fid}`}。请确认链接有效、提取码正确；若刚转存完，稍等片刻后改用 --src-quark-fid ${dir.fid} 取材。`);
  }
  util.log(`已转存 ${items.length} 个文件/文件夹到 ${saveDir || `fid:${dir.fid}`}`);
  args['src-quark-fid'] = dir.fid;
  delete args['src-share'];
}

function runScan(args, range, outDir) {
  const hasLocal = !!args.src;
  const hasQuark = !!args['src-quark'] || !!args['src-quark-fid'];
  if (hasLocal && hasQuark) throw new Error('--src 和 --src-quark 只能二选一');
  const opts = scanOptions(args, range, outDir);
  let result;
  if (hasLocal) {
    result = scanMod.scanLocal(Object.assign({ root: args.src }, opts));
  } else if (hasQuark) {
    const q = quarkOpts(args);
    quarkMod.ensureAuth(q);
    let dir;
    if (args['src-quark-fid']) dir = { fid: String(args['src-quark-fid']), path: '' };
    else dir = quarkMod.resolveQuarkDir(q, args['src-quark'], { rootFid: args['quark-root-fid'] });
    const entries = quarkMod.walkDir(q, dir.fid, quarkWalkOptions(args));
    result = scanMod.scanQuarkEntries(Object.assign({
      entries,
      root: dir.path || args['src-quark'] || ''
    }, opts));
  } else {
    const q = quarkOpts(args);
    quarkMod.ensureAuth(q);
    const folders = findGlassesBackups(q);
    const seen = new Set();
    const entries = [];
    for (const folder of folders) {
      util.log(`云端素材目录：我的备份 / ${folder.filename}`);
      const list = quarkMod.walkDir(q, folder.fid, quarkWalkOptions(args));
      for (const item of list) {
        if (seen.has(item.fid)) continue;
        seen.add(item.fid);
        entries.push(Object.assign({}, item, {
          rel_path: `我的备份/${folder.filename}/${item.rel_path || item.filename}`
        }));
      }
    }
    result = scanMod.scanQuarkEntries(Object.assign({
      entries,
      root: `我的备份/${folders.map((f) => f.filename).join(' + ')}`
    }, opts));
  }
  const summary = scanMod.summarizeScan(result);
  result.summary = summary;
  const scanFile = path.resolve(args['scan-file'] || path.join(outDir, 'scan.json'));
  util.writeJson(scanFile, {
    summary,
    source: result.source,
    root: result.root,
    skipped: result.skipped,
    candidates: result.candidates
  });
  return { result, scanFile, summary };
}

function printScanSummary(summary, scanFile) {
  console.log(`扫描完成：${summary.candidates} 张候选照片`);
  console.log(`来源：${summary.source}  ${summary.root || ''}`);
  console.log(`范围：${summary.range.start} ~ ${summary.range.end}`);
  console.log(`设备：${JSON.stringify(summary.byDevice)}`);
  console.log(`时间来源：${JSON.stringify(summary.byTimeSource)}`);
  console.log(`跳过：${JSON.stringify(summary.skipped)}`);
  console.log(`扫描文件：${scanFile}`);
}

function printCoverage(coverage) {
  if (!coverage) return;
  const range = `${String(coverage.startHour).padStart(2, '0')}:00-${String(coverage.endHour).padStart(2, '0')}:00`;
  const missing = (coverage.missingHours || []).map((h) => `${String(h).padStart(2, '0')}:00`);
  if (missing.length) {
    console.log(`时段覆盖：${coverage.coveredSlots}/${coverage.totalSlots}（${range}），缺 ${missing.join('、')}`);
  } else {
    console.log(`时段覆盖：${coverage.coveredSlots}/${coverage.totalSlots}（${range}），每小时都有素材`);
  }
}

function printSelection(selection, outDir) {
  console.log(`选片完成：${selection.selectedCount} 张，目标 ${selection.targetShots} 镜头`);
  printCoverage(selection.coverage);
  if (selection.diversity) {
    const byMonth = Object.entries(selection.diversity.byMonth || {}).map(([m, n]) => `${m}:${n}`).join(' ');
    console.log(`日期分布：${selection.diversity.distinctDays} 个拍摄日 / ${selection.diversity.distinctMonths} 个月  ${byMonth}`);
  }
  console.log('');
  console.log(' #  拍摄时间             尺寸        评分   文件');
  for (const s of selection.shots) {
    console.log(`${String(s.order).padStart(2, '0')}  ${s.timeDisplay}  ${String(s.width || '?') + 'x' + String(s.height || '?')}  ${String(s.score == null ? '-' : s.score).padStart(6)}  ${s.relPath}`);
  }
  console.log('');
  console.log(`选片 JSON：${path.join(outDir, 'selection.json')}`);
  console.log(`候选清单：${path.join(outDir, 'candidates.html')}（按小时分组，⭐ 为当前入选）`);
  console.log(`故事板：${path.join(outDir, 'storyboard.html')}`);
  console.log('把 candidates.html / 上面的清单给用户确认；要换片就用编号重跑（例如 --pick 6,23,88-90）。');
}

async function cmdProbe(args) {
  let quarkCli = null;
  let quarkError = null;
  try {
    quarkCli = quarkMod.findQuarkCli(args['quark-cli']);
  } catch (err) {
    quarkError = err.message;
  }
  const report = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cwd: process.cwd(),
    ffmpeg: util.findFfmpeg(),
    ffprobe: util.findFfprobe(),
    font: util.resolveFont(args.font),
    cjkFont: util.resolveCjkFont(args.font),
    quarkCli,
    quarkError,
    outDir: getOutDir(args)
  };
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Node：${report.node}`);
    console.log(`平台：${report.platform} ${report.arch}`);
    console.log(`ffmpeg：${report.ffmpeg || '未找到'}`);
    console.log(`ffprobe：${report.ffprobe || '未找到'}`);
    console.log(`字体：${report.font || '未找到'}`);
    console.log(`中文字体：${report.cjkFont || '未找到（probe-image 会自动改用英文文案）'}`);
    console.log(`夸克 CLI：${report.quarkCli || '未找到（' + report.quarkError + '）'}`);
    console.log(`默认输出目录：${report.outDir}`);
  }
}

function probeImageFilter(cjk) {
  const W = 1080;
  const H = 810;
  const bw = 300;
  const bh = 200;
  const gapX = 30;
  const gapY = 46;
  const startX = (W - (bw * 3 + gapX * 2)) / 2;
  const startY = 238;
  const colors = ['0x2f6f8f', '0x8f5a2f', '0x4f8f3f', '0x6f3f8f', '0x8f3f5a', '0x3f5a8f'];
  const title = cjk ? '千问 App 图片显示测试' : 'App Image Display Test';
  const subtitle = cjk
    ? '看到这张图，说明技能生成的图片能在 App 里展示'
    : 'If you can see this image, the App shows generated images';
  const parts = [
    `drawtext=fontfile=probe-font.ttf:text=${title}:fontcolor=white:fontsize=46:x=(w-text_w)/2:y=54`,
    `drawtext=fontfile=probe-font.ttf:text=${subtitle}:fontcolor=0x9fb3c8:fontsize=26:x=(w-text_w)/2:y=136`
  ];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c;
      const x = startX + c * (bw + gapX);
      const y = startY + r * (bh + gapY);
      parts.push(`drawbox=x=${x}:y=${y}:w=${bw}:h=${bh}:color=${colors[i]}:t=fill`);
      parts.push(`drawtext=fontfile=probe-font.ttf:text=#0${i + 1}:fontcolor=white:fontsize=44:x=${x}+(${bw}-text_w)/2:y=${y}+(${bh}-text_h)/2`);
    }
  }
  parts.push(`drawtext=fontfile=probe-font.ttf:text=queen-my-day · probe-image:fontcolor=0x6b7a8c:fontsize=20:x=(w-text_w)/2:y=h-50`);
  return parts.join(',');
}

async function cmdProbeImage(args) {
  const outDir = getOutDir(args);
  util.ensureDir(outDir);
  const ffmpeg = util.findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，无法生成测试图。先跑 probe 检查环境。');
  const cjkFont = util.resolveCjkFont(args.font);
  const font = cjkFont || util.resolveFont(args.font);
  if (!font) throw new Error('未找到可用字体，无法绘制测试图；可用 --font 指定 .ttf/.ttc');
  const name = args['image-name'] || 'app-image-test.jpg';
  const outFile = path.join(outDir, name);
  const fontCopy = path.join(outDir, 'probe-font.ttf');
  fs.copyFileSync(font, fontCopy);
  try {
    util.run(ffmpeg, [
      '-y', '-f', 'lavfi',
      '-i', 'color=c=0x101820:s=1080x810:d=1',
      '-vf', probeImageFilter(!!cjkFont),
      '-frames:v', '1', '-q:v', '3', name
    ], { cwd: outDir });
  } finally {
    try { fs.unlinkSync(fontCopy); } catch (_) {}
  }
  const size = fs.statSync(outFile).size;
  if (args.json) {
    console.log(JSON.stringify({ file: outFile, bytes: size }, null, 2));
  } else {
    console.log(`测试卡已生成：${outFile}`);
    console.log(`大小：${util.humanSize(size)}`);
    console.log('把这张图作为图片/附件发给用户，让用户看聊天里能否直接显示：');
    console.log('  1) 直接显示图片 → 支持图片墙；');
    console.log('  2) 只有文件卡片、点开能看 → 图片附件 + 文字编号清单；');
    console.log('  3) 完全看不到 → 只用文字清单，HTML 仅限 PC。');
  }
}


async function cmdScan(args) {
  const range = resolveRange(args);
  const outDir = getOutDir(args);
  importShare(args);
  const { scanFile, summary } = runScan(args, range, outDir);
  if (args.json) console.log(JSON.stringify({ scanFile, summary }, null, 2));
  else printScanSummary(summary, scanFile);
}

async function cmdSelect(args) {
  const range = resolveRange(args);
  const outDir = getOutDir(args);
  let source;
  let root;
  let candidates;
  let scanFile = null;
  if (args.scan) {
    const data = util.readJson(path.resolve(args.scan));
    source = data.source;
    root = data.root;
    candidates = data.candidates || [];
  } else {
    if (args['src-share']) importShare(args);
    const scanned = runScan(args, range, outDir);
    source = scanned.result.source;
    root = scanned.result.root;
    candidates = scanned.result.candidates;
    scanFile = scanned.scanFile;
    if (!args.json) printScanSummary(scanned.summary, scanned.scanFile);
  }
  if (!candidates.length) throw new Error('没有候选照片，无法选片');
  const ffmpeg = util.findFfmpeg();
  if (!ffmpeg) util.log('未找到 ffmpeg，画质评分将退化为尺寸/文件大小评分');
  const plan = resolveShotPlan(args, candidates);
  if (!args.json) util.log(`剪辑方案：主题=${plan.theme}，节奏=${plan.shotSec}s/张，目标=${plan.targetShots} 张，运镜=${plan.motion}，成片约 ${plan.duration}s`);
  const selection = await selectMod.selectShots({
    candidates,
    startMs: range.startMs,
    endMs: range.endMs,
    targetShots: plan.targetShots,
    pick: args.pick,
    skipScore: !!args['skip-score'] || !ffmpeg,
    ffmpeg,
    outDir,
    duration: plan.duration,
    theme: plan.theme,
    shotSeconds: plan.shotSec,
    motion: plan.motion,
    source,
    root,
    coverageStartHour: args['coverage-start'] !== undefined ? Number(args['coverage-start']) : 6,
    coverageEndHour: args['coverage-end'] !== undefined ? Number(args['coverage-end']) : 24,
    coveragePolicy: args['coverage-policy'] || 'warn',
    coverageMode: plan.coverageMode,
    orderMode: args.order || 'clock',
    candidatesLimit: parseCandidatesLimit(args['candidates-limit'])
  });
  if (args.json) {
    console.log(JSON.stringify({
      scanFile,
      selectionFile: path.join(outDir, 'selection.json'),
      storyboard: path.join(outDir, 'storyboard.html'),
      selectedCount: selection.selectedCount,
      coverage: selection.coverage
    }, null, 2));
  } else {
    printSelection(selection, outDir);
  }
}

function selectionToShots(selection) {
  return (selection.shots || []).map((s) => Object.assign({}, s));
}

function validateFit(args) {
  const fit = args.fit || 'blur';
  if (fit !== 'blur' && fit !== 'crop') {
    throw new Error('--fit 只能是 blur（全画面 + 模糊背景）或 crop（放大裁切铺满）');
  }
  return fit;
}

function validateWatermark(args) {
  const mode = String(args.watermark || 'both').trim().toLowerCase();
  if (mode !== 'both' && mode !== 'left' && mode !== 'off') {
    throw new Error('--watermark 只能是 both（左下角 + 右下角）、left（仅左下角）或 off（关闭水印）');
  }
  return mode;
}

async function renderSelection(args, selection, outDir) {
  const shots = selectionToShots(selection);
  if (!shots.length) throw new Error('selection.json 没有镜头');
  const fit = validateFit(args);
  const watermarkMode = validateWatermark(args);
  const missing = shots.filter((s) => !s.absPath);
  if (missing.length) {
    throw new Error(`有 ${missing.length} 个镜头没有本地文件。夸克素材请用 run --src-quark 自动下载，或先用 select 后手动补齐。`);
  }
  const { ffmpeg, ffprobe } = util.requireFfmpeg();
  const music = resolveMusic(args);
  const outFile = resolveOutFile(args, outDir);
  const res = await renderMod.renderVideo({
    shots,
    ffmpeg,
    ffprobe,
    outFile,
    duration: args.duration !== undefined ? args.duration : (selection.durationSec || 30),
    totalDuration: args.cuts ? Number(args.duration || 0) || undefined : undefined,
    cutTimes: parseCuts(args.cuts),
    width: args.width || 1080,
    height: args.height || 1620,
    fps: args.fps || 30,
    xfade: args.xfade || 0.25,
    timestampMode: args.timestamp || 'clock',
    timestampPos: args['timestamp-pos'] || 'left',
    fit,
    motion: args.motion ? resolveMotion(args, selection.theme) : (selection.motion || 'none'),
    watermarkMode,
    watermarkLeft: args['watermark-left'] ? path.resolve(args['watermark-left']) : undefined,
    watermarkRight: args['watermark-right'] ? path.resolve(args['watermark-right']) : undefined,
    watermarkScale: args['watermark-scale'],
    watermarkMargin: args['watermark-margin'],
    watermarkOpacity: args['watermark-opacity'],
    music,
    sfx: resolveSfx(args),
    bgmVolume: args['bgm-volume'] !== undefined ? args['bgm-volume'] : 0.8,
    sfxVolume: args['sfx-volume'] !== undefined ? args['sfx-volume'] : 0.45,
    overwrite: !!args.overwrite,
    keepWork: !!args['keep-work'],
    preset: args.preset,
    crf: args.crf,
    font: args.font
  });
  await maybeUpload(args, res.output);
  return res;
}

function maybeUpload(args, videoPath) {
  if (!args['out-quark'] && !args['out-quark-fid']) return null;
  if (args['no-upload']) return null;
  const q = quarkOpts(args);
  quarkMod.ensureAuth(q);
  let dir;
  if (args['out-quark-fid']) dir = { fid: String(args['out-quark-fid']), path: '' };
  else dir = quarkMod.ensureQuarkDir(q, args['out-quark'], { rootFid: args['quark-root-fid'] });
  const data = quarkMod.uploadFiles(q, [videoPath], dir.fid);
  console.log(`已上传到夸克：${args['out-quark'] || dir.fid}`);
  return data;
}

async function cmdRender(args) {
  const range = resolveRange(args);
  const outDir = getOutDir(args);
  const selectionPath = path.resolve(args.selection || path.join(outDir, 'selection.json'));
  if (!fs.existsSync(selectionPath)) throw new Error(`找不到选片文件：${selectionPath}。请先运行 select 或 run。`);
  const selection = util.readJson(selectionPath);
  if (!selection.range) {
    selection.range = { start: new Date(range.startMs).toISOString(), end: new Date(range.endMs).toISOString() };
  }
  const res = await renderSelection(args, selection, outDir);
  if (args.json) console.log(JSON.stringify(res, null, 2));
  else {
    console.log(`成片已生成：${res.output}`);
    console.log(`规格：${res.width}x${res.height} @ ${res.fps}，${res.duration}s，${res.shots} 个镜头`);
    if (res.music) console.log(`BGM：${res.music}`);
  }
}

async function materializeQuarkShots(args, shots, outDir) {
  const q = quarkOpts(args);
  quarkMod.ensureAuth(q);
  const root = path.join(outDir, '.year-recap-work', 'quark-src');
  util.ensureDir(root);
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    if (!shot.fid) throw new Error(`镜头 #${i + 1} 缺少夸克 fid，无法下载`);
    const targetDir = path.join(root, String(i + 1).padStart(3, '0'));
    util.ensureDir(targetDir);
    util.log(`下载夸克素材 ${i + 1}/${shots.length}：${shot.relPath || shot.name}`);
    const local = quarkMod.downloadFile(q, shot.fid, targetDir, shot.name);
    shot.absPath = local;
    const meta = readMeta(local);
    if (meta.exifDate) {
      shot.capturedMs = meta.exifDate;
      shot.capturedAt = new Date(meta.exifDate).toISOString();
      shot.timeDisplay = util.formatTimestamp(meta.exifDate, args.timestamp || 'clock');
      shot.timeSource = 'exif';
      shot.timeEstimated = false;
    }
    if (meta.width && meta.height) {
      shot.width = meta.width;
      shot.height = meta.height;
    }
    if (meta.make || meta.model) {
      shot.make = meta.make;
      shot.model = meta.model;
    }
  }
  shots = selectMod.orderShots(shots, args.order || 'clock');
  shots.forEach((shot, i) => { shot.order = i + 1; });
  return shots;
}

async function cmdRun(args) {
  const range = resolveRange(args);
  const outDir = getOutDir(args);
  const fit = validateFit(args);
  importShare(args);
  const scanned = runScan(args, range, outDir);
  if (!args.json) printScanSummary(scanned.summary, scanned.scanFile);
  const ffmpeg = util.findFfmpeg();
  if (!ffmpeg) util.log('未找到 ffmpeg：选片将用元数据评分，渲染阶段会再次检查');
  const isQuark = scanned.result.source === 'quark';
  const plan = resolveShotPlan(args, scanned.result.candidates);
  if (!args.json) util.log(`剪辑方案：主题=${plan.theme}，节奏=${plan.shotSec}s/张，目标=${plan.targetShots} 张，运镜=${plan.motion}，填充=${fit === 'crop' ? '放大裁切铺满' : '全画面 + 模糊背景'}，成片约 ${plan.duration}s`);
  const selection = await selectMod.selectShots({
    candidates: scanned.result.candidates,
    startMs: range.startMs,
    endMs: range.endMs,
    targetShots: plan.targetShots,
    pick: args.pick,
    skipScore: isQuark || !!args['skip-score'] || !ffmpeg,
    ffmpeg,
    outDir,
    duration: plan.duration,
    theme: plan.theme,
    shotSeconds: plan.shotSec,
    motion: plan.motion,
    source: scanned.result.source,
    root: scanned.result.root,
    coverageStartHour: args['coverage-start'] !== undefined ? Number(args['coverage-start']) : 6,
    coverageEndHour: args['coverage-end'] !== undefined ? Number(args['coverage-end']) : 24,
    coveragePolicy: args['coverage-policy'] || 'warn',
    coverageMode: plan.coverageMode,
    orderMode: args.order || 'clock',
    candidatesLimit: parseCandidatesLimit(args['candidates-limit'])
  });
  if (!args.json) printSelection(selection, outDir);

  if (isQuark) {
    selection.shots = await materializeQuarkShots(args, selection.shots, outDir);
    selection.selectedCount = selection.shots.length;
    if (ffmpeg) {
      util.log('对下载后的夸克素材重新做画质评分');
      await selectMod.scoreCandidates(selection.shots, { ffmpeg, scoreConcurrency: 4 });
    }
    util.writeJson(path.join(outDir, 'selection.json'), selection);
    selectMod.writeStoryboardHtml(path.join(outDir, 'storyboard.html'), Object.assign({}, selection, { durationSec: selection.durationSec || args.duration || 30 }));
    selectMod.writeStoryboardMd(path.join(outDir, 'storyboard.md'), selection);
  }

  if (args['dry-run']) {
    console.log(`画面填充：${fit === 'crop' ? '放大裁切铺满（--fit crop）' : '全画面 + 模糊背景（--fit blur）'}。确认后去掉 --dry-run 渲染。`);
    console.log('dry-run：已完成扫描和选片，未渲染。');
    return;
  }
  const res = await renderSelection(args, selection, outDir);
  if (args.json) {
    console.log(JSON.stringify({
      scanFile: scanned.scanFile,
      selectionFile: path.join(outDir, 'selection.json'),
      storyboard: path.join(outDir, 'storyboard.html'),
      video: res
    }, null, 2));
  } else {
    console.log(`成片已生成：${res.output}`);
    console.log(`规格：${res.width}x${res.height} @ ${res.fps}，${res.duration}s，${res.shots} 个镜头`);
  }
}

async function cmdQuarkLogin(args) {
  const token = args.token || process.env.QUARK_TOKEN;
  if (!token) {
    throw new Error('请先在千问办公的官方「夸克网盘」技能里完成登录授权；或设置 QUARK_TOKEN / 用 --token 传入 token（不要发到公开聊天）。');
  }
  quarkMod.loginWithToken(quarkOpts(args), token);
  console.log('夸克登录成功。');
}

async function cmdQuarkBrowse(args) {
  const q = quarkOpts(args);
  quarkMod.ensureAuth(q);
  let dir;
  if (args.fid) dir = { fid: String(args.fid), path: '' };
  else dir = quarkMod.resolveQuarkDir(q, args.path || '', { rootFid: args['quark-root-fid'] });
  const items = quarkMod.listDir(q, dir.fid);
  if (args.json) {
    console.log(JSON.stringify({ fid: dir.fid, path: dir.path, items }, null, 2));
    return;
  }
  console.log(`目录：${dir.path || '/'}  fid=${dir.fid || '(root)'}`);
  for (const item of items) {
    const kind = item.category === 0 ? 'DIR ' : 'FILE';
    console.log(`${kind}  ${item.fid}  ${item.filename}  ${item.size || ''}  ${item.shoot_device || ''}`);
  }
}

async function cmdQuarkUpload(args) {
  if (!args.file) throw new Error('请用 --file 指定要上传的文件');
  const q = quarkOpts(args);
  quarkMod.ensureAuth(q);
  let dir;
  if (args['out-quark-fid']) dir = { fid: String(args['out-quark-fid']), path: '' };
  else dir = quarkMod.ensureQuarkDir(q, args['out-quark'] || args.path || '', { rootFid: args['quark-root-fid'] });
  const data = quarkMod.uploadFiles(q, [path.resolve(args.file)], dir.fid);
  console.log(`已上传：${path.resolve(args.file)} -> ${dir.path || dir.fid}`);
  if (data) console.log(JSON.stringify(data, null, 2));
}

async function main() {
  const args = util.parseArgs(process.argv.slice(2));
  if (!args.command || args.help) {
    usage();
    return;
  }
  switch (args.command) {
    case 'probe': return cmdProbe(args);
    case 'probe-image': return cmdProbeImage(args);
    case 'scan': return cmdScan(args);
    case 'select': return cmdSelect(args);
    case 'render': return cmdRender(args);
    case 'run': return cmdRun(args);
    case 'quark-login': return cmdQuarkLogin(args);
    case 'quark-browse': return cmdQuarkBrowse(args);
    case 'quark-upload': return cmdQuarkUpload(args);
    default:
      usage();
      throw new Error(`未知命令：${args.command}`);
  }
}

main().catch((err) => {
  if (err && err.name === 'QuarkAuthError') {
    console.error(`[year-recap] 夸克未登录：${err.message}`);
  } else {
    console.error(`[year-recap] 失败：${err.message}`);
  }
  if (process.env.DEBUG || process.argv.includes('--debug')) {
    console.error(err && err.stack ? err.stack : err);
  }
  process.exit(1);
});
