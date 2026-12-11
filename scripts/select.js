'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { run, runAsync, mapLimit, formatTimestamp, log, humanSize, ensureDir, writeJson, writeText } = require('./util');

function parsePick(spec, candidates) {
  if (!spec) return null;
  const tokens = String(spec).split(/[,\s]+/).filter(Boolean);
  const picked = [];
  const seen = new Set();
  for (const token of tokens) {
    const range = token.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
        const rec = candidates.find((c) => c.index === i);
        if (rec && !seen.has(rec)) { seen.add(rec); picked.push(rec); }
      }
      continue;
    }
    if (/^\d+$/.test(token)) {
      const rec = candidates.find((c) => c.index === Number(token));
      if (rec && !seen.has(rec)) { seen.add(rec); picked.push(rec); }
      continue;
    }
    const rec = candidates.find((c) => c.name === token || c.relPath === token || path.basename(c.relPath) === token);
    if (rec && !seen.has(rec)) { seen.add(rec); picked.push(rec); }
  }
  if (!picked.length) throw new Error(`--pick 没有匹配到任何候选：${spec}`);
  picked.sort((a, b) => a.capturedMs - b.capturedMs);
  return picked;
}

async function scoreOne(ffmpeg, rec, timeoutMs) {
  if (!rec.absPath) return null;
  const args = [
    '-hide_banner', '-v', 'info', '-i', rec.absPath,
    '-vf', 'scale=512:-1,blurdetect,signalstats,metadata=print',
    '-frames:v', '1', '-f', 'null', '-'
  ];
  const res = await runAsync(ffmpeg, args, { timeout: timeoutMs || 20000 });
  const text = `${res.stderr || ''}\n${res.stdout || ''}`;
  const blurMatch = text.match(/blur mean:\s*([0-9.]+)/);
  const yavgMatch = text.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/);
  if (!blurMatch && !yavgMatch) return null;
  const blur = blurMatch ? Number(blurMatch[1]) : 12;
  const yavg = yavgMatch ? Number(yavgMatch[1]) : 128;
  const minDim = Math.min(rec.width || 0, rec.height || 0);
  const resFactor = Math.min(1, (minDim || 1080) / 1080);
  const exposureFactor = (yavg < 40 || yavg > 215) ? 0.55 : 1;
  const sharpScore = 1000 / (1 + Math.max(0, blur));
  const sizeFactor = Math.min(1, 0.8 + Math.log10((rec.size || 1)) / 20);
  const score = sharpScore * resFactor * exposureFactor * sizeFactor;
  return {
    blur: Number(blur.toFixed(2)),
    yavg: Number(yavg.toFixed(1)),
    score: Number(score.toFixed(1)),
    scoreMode: 'ffmpeg'
  };
}

function fallbackScore(rec) {
  const minDim = Math.min(rec.width || 0, rec.height || 0);
  const resFactor = Math.min(1, (minDim || 1080) / 1080);
  const sizeFactor = Math.min(1, 0.8 + Math.log10((rec.size || 1)) / 20);
  return {
    blur: null,
    yavg: null,
    score: Number((1000 * resFactor * sizeFactor).toFixed(1)),
    scoreMode: 'metadata'
  };
}

async function scoreCandidates(candidates, options) {
  const opts = options || {};
  const ffmpeg = opts.ffmpeg;
  const skipScore = opts.skipScore || !ffmpeg;
  const limit = opts.scoreConcurrency || 6;
  let done = 0;
  await mapLimit(candidates, limit, async (rec) => {
    let result = null;
    if (!skipScore) {
      try {
        result = await scoreOne(ffmpeg, rec, opts.timeoutMs || 20000);
      } catch (_) {
        result = null;
      }
    }
    if (!result) result = fallbackScore(rec);
    Object.assign(rec, result);
    done++;
    if (opts.onProgress && (done === candidates.length || done % 100 === 0)) {
      opts.onProgress(done, candidates.length);
    }
  });
  return candidates;
}

function pickByBuckets(candidates, targetShots, startMs, endMs) {
  const n = Math.max(1, targetShots);
  const span = Math.max(1, endMs - startMs + 1);
  const buckets = Array.from({ length: n }, () => []);
  for (const rec of candidates) {
    let idx = Math.floor(((rec.capturedMs - startMs) / span) * n);
    idx = Math.max(0, Math.min(n - 1, idx));
    buckets[idx].push(rec);
  }
  const selected = [];
  for (const bucket of buckets) {
    if (!bucket.length) continue;
    bucket.sort((a, b) => (b.score || 0) - (a.score || 0));
    selected.push(bucket[0]);
  }
  if (selected.length < n) {
    const chosen = new Set(selected);
    const rest = candidates.slice().sort((a, b) => (b.score || 0) - (a.score || 0));
    for (const rec of rest) {
      if (selected.length >= n) break;
      if (chosen.has(rec)) continue;
      selected.push(rec);
      chosen.add(rec);
    }
  }
  selected.sort((a, b) => a.capturedMs - b.capturedMs);
  return selected.slice(0, n);
}

function hourLabel(hour) {
  return `${String(hour).padStart(2, '0')}:00-${String(hour + 1).padStart(2, '0')}:00`;
}

function analyzeHourCoverage(candidates, startHour, endHour) {
  const startRaw = Number(startHour);
  const endRaw = Number(endHour);
  const start = Math.max(0, Math.min(23, Number.isFinite(startRaw) ? startRaw : 6));
  const end = Math.max(start + 1, Math.min(24, Number.isFinite(endRaw) ? endRaw : 24));
  const slots = [];
  for (let h = start; h < end; h++) {
    slots.push({ hour: h, label: hourLabel(h), count: 0, best: null });
  }
  for (const rec of candidates) {
    const h = new Date(rec.capturedMs).getHours();
    if (h < start || h >= end) continue;
    const slot = slots[h - start];
    slot.count++;
    if (!slot.best || (rec.score || 0) > (slot.best.score || 0)) slot.best = rec;
  }
  const missing = slots.filter((s) => s.count === 0);
  return {
    startHour: start,
    endHour: end,
    totalSlots: slots.length,
    coveredSlots: slots.length - missing.length,
    missingHours: missing.map((s) => s.hour),
    slots,
    complete: missing.length === 0
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function monthKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function countDistinctDates(list) {
  const set = new Set();
  for (const rec of list) set.add(dateKey(rec.capturedMs));
  return set.size;
}

function diversityStats(selected) {
  const days = new Set();
  const months = new Map();
  for (const rec of selected) {
    days.add(dateKey(rec.capturedMs));
    const mk = monthKey(rec.capturedMs);
    months.set(mk, (months.get(mk) || 0) + 1);
  }
  const byMonth = {};
  for (const key of Array.from(months.keys()).sort()) byMonth[key] = months.get(key);
  return {
    distinctDays: days.size,
    distinctMonths: months.size,
    byMonth
  };
}

function pickByHourCoverage(candidates, targetShots, options) {
  const opts = options || {};
  const policy = opts.coveragePolicy || 'warn';
  const coverage = analyzeHourCoverage(candidates, opts.coverageStartHour, opts.coverageEndHour);
  if (coverage.totalSlots > targetShots) {
    const msg = `目标镜头数 ${targetShots} 少于时段覆盖要求 ${coverage.totalSlots} 个（${coverage.startHour}:00-${coverage.endHour}:00 每小时至少一张）。请增大 --target-shots，或缩小覆盖时段。`;
    if (policy === 'strict') throw new Error(msg);
    log(`警告：${msg}`);
  }
  if (coverage.missingHours.length) {
    const labels = coverage.missingHours.map((h) => hourLabel(h)).join('、');
    const msg = `时段覆盖不足：${labels} 没有任何候选照片（${coverage.coveredSlots}/${coverage.totalSlots} 小时有素材）。`;
    if (policy === 'strict') throw new Error(msg);
    log(`警告：${msg} 将以现有小时代表 + 高分补位的方式继续。`);
  } else {
    log(`时段覆盖检查通过：${coverage.startHour}:00-${coverage.endHour}:00 每小时都有候选照片。`);
  }

  const slots = coverage.slots.map((s) => ({ hour: s.hour, label: s.label, candidates: [] }));
  for (const rec of candidates) {
    const h = new Date(rec.capturedMs).getHours();
    if (h < coverage.startHour || h >= coverage.endHour) continue;
    slots[h - coverage.startHour].candidates.push(rec);
  }
  const active = slots.filter((s) => s.candidates.length);
  active.sort((a, b) =>
    countDistinctDates(a.candidates) - countDistinctDates(b.candidates) ||
    a.candidates.length - b.candidates.length ||
    a.hour - b.hour
  );
  let useSlots = active;
  if (useSlots.length > targetShots) {
    useSlots = useSlots.slice()
      .sort((a, b) => Math.max(...b.candidates.map((r) => r.score || 0)) - Math.max(...a.candidates.map((r) => r.score || 0)))
      .slice(0, targetShots);
  }

  const usedDates = new Set();
  const monthCounts = new Map();
  const chosen = [];
  const chosenSet = new Set();
  const chosenByHour = new Map();
  let relaxedDateSlots = 0;

  function monthFactor(rec) {
    const mk = monthKey(rec.capturedMs);
    const count = monthCounts.get(mk) || 0;
    if (count === 0) return 1.25;
    if (count === 1) return 1.10;
    return Math.max(0.8, 1 - 0.06 * count);
  }

  function composite(rec) {
    return (rec.score || 0) * monthFactor(rec);
  }

  function addPick(rec) {
    chosen.push(rec);
    chosenSet.add(rec);
    usedDates.add(dateKey(rec.capturedMs));
    const mk = monthKey(rec.capturedMs);
    monthCounts.set(mk, (monthCounts.get(mk) || 0) + 1);
  }

  for (const slot of useSlots) {
    const ranked = slot.candidates.slice().sort((a, b) => composite(b) - composite(a));
    let pick = ranked.find((rec) => !usedDates.has(dateKey(rec.capturedMs)));
    if (!pick) {
      pick = ranked[0];
      relaxedDateSlots++;
    }
    addPick(pick);
    chosenByHour.set(slot.hour, pick);
  }

  const rest = candidates.filter((rec) => !chosenSet.has(rec));
  let relaxedDateExtras = 0;
  while (chosen.length < targetShots) {
    let best = null;
    let bestScore = -Infinity;
    for (const rec of rest) {
      if (chosenSet.has(rec)) continue;
      if (usedDates.has(dateKey(rec.capturedMs))) continue;
      const s = composite(rec);
      if (s > bestScore) { bestScore = s; best = rec; }
    }
    if (!best) break;
    addPick(best);
  }
  if (chosen.length < targetShots) {
    while (chosen.length < targetShots) {
      let best = null;
      let bestScore = -Infinity;
      for (const rec of rest) {
        if (chosenSet.has(rec)) continue;
        const s = composite(rec);
        if (s > bestScore) { bestScore = s; best = rec; }
      }
      if (!best) break;
      relaxedDateExtras++;
      addPick(best);
    }
  }

  chosen.sort((a, b) => a.capturedMs - b.capturedMs);
  const diversity = Object.assign(diversityStats(chosen), {
    relaxedDateSlots,
    relaxedDateExtras
  });
  return {
    selected: chosen.slice(0, targetShots),
    diversity,
    coverage: {
      policy,
      startHour: coverage.startHour,
      endHour: coverage.endHour,
      totalSlots: coverage.totalSlots,
      coveredSlots: coverage.coveredSlots,
      selectedSlots: chosenByHour.size,
      missingHours: coverage.missingHours,
      complete: coverage.complete,
      slots: coverage.slots.map((s) => {
        const pick = chosenByHour.get(s.hour);
        return {
          hour: s.hour,
          label: s.label,
          count: s.count,
          selected: pick ? {
            index: pick.index,
            name: pick.name,
            capturedAt: pick.capturedAt,
            score: pick.score
          } : null,
          best: s.best ? {
            index: s.best.index,
            name: s.best.name,
            capturedAt: s.best.capturedAt,
            score: s.best.score
          } : null
        };
      })
    }
  };
}

function buildAlternatives(selected, candidates, radiusMs) {
  const chosen = new Set(selected);
  const result = {};
  for (const main of selected) {
    const within = [];
    for (const rec of candidates) {
      if (chosen.has(rec)) continue;
      if (Math.abs(rec.capturedMs - main.capturedMs) <= radiusMs) within.push(rec);
    }
    within.sort((a, b) => (b.score || 0) - (a.score || 0));
    const alts = within.slice(0, 2).map((rec) => ({
      index: rec.index,
      time: rec.capturedAt,
      timeDisplay: formatTimestamp(rec.capturedMs, 'minute'),
      name: rec.name,
      relPath: rec.relPath,
      fid: rec.fid || undefined,
      score: rec.score || 0,
      within60min: Math.abs(rec.capturedMs - main.capturedMs) <= 60 * 60 * 1000
    }));
    result[main.index] = alts;
  }
  return result;
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function imageUrl(rec) {
  if (rec.absPath) {
    try { return pathToFileURL(rec.absPath).href; } catch (_) {}
  }
  return '';
}

function coverageSummaryText(coverage) {
  if (!coverage) return '';
  const missing = coverage.missingHours || [];
  const range = `${String(coverage.startHour).padStart(2, '0')}:00-${String(coverage.endHour).padStart(2, '0')}:00`;
  if (missing.length) {
    return `时段覆盖 ${coverage.coveredSlots}/${coverage.totalSlots}（${range}，缺 ${missing.map((h) => hourLabel(h)).join('、')}）`;
  }
  return `时段覆盖 ${coverage.coveredSlots}/${coverage.totalSlots}（${range}，每小时都有素材）`;
}

function diversitySummaryText(diversity) {
  if (!diversity) return '';
  return `${diversity.distinctDays} 个拍摄日 / ${diversity.distinctMonths} 个月`;
}

function writeStoryboardHtml(file, data) {
  const { shots, alternatives, targetShots, durationSec, title, coverage, diversity } = data;
  const startMs = data.startMs !== undefined ? data.startMs : (data.range && data.range.startMs);
  const endMs = data.endMs !== undefined ? data.endMs : (data.range && data.range.endMs);
  const cards = shots.map((s) => {
    const url = imageUrl(s);
    const alts = alternatives[s.index] || [];
    return `
    <article class="card">
      <div class="thumb">${url ? `<img src="${escapeHtml(url)}" loading="lazy" alt="${escapeHtml(s.name)}">` : '<div class="ph">夸克云端素材（下载后生成缩略图）</div>'}</div>
      <div class="meta">
        <div class="idx">#${String(s.index).padStart(2, '0')} <span class="time">${escapeHtml(formatTimestamp(s.capturedMs, 'minute'))}</span></div>
        <div class="name" title="${escapeHtml(s.relPath)}">${escapeHtml(s.name)}</div>
        <div class="sub">${s.width || '?'}×${s.height || '?'} · ${humanSize(s.size)} · ${escapeHtml(s.device || '')} · 评分 ${s.score == null ? '-' : s.score}</div>
        ${alts.length ? `<div class="alts">备选：${alts.map((a) => `#${a.index}（${escapeHtml(a.timeDisplay)}）`).join('、')}</div>` : ''}
      </div>
    </article>`;
  }).join('\n');
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title || '年度高光时刻选片')}</title>
<style>
:root{color-scheme:dark}
body{margin:0;padding:24px;background:#111;color:#eee;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
h1{font-size:20px;margin:0 0 6px}
.summary{color:#9aa;margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
.card{background:#1b1b1f;border:1px solid #2c2c33;border-radius:12px;overflow:hidden}
.thumb{aspect-ratio:4/3;background:#222;display:flex;align-items:center;justify-content:center;overflow:hidden}
.thumb img{width:100%;height:100%;object-fit:cover}
.ph{color:#778;font-size:12px;padding:16px;text-align:center}
.meta{padding:10px 12px 12px}
.idx{font-weight:700;color:#7ec8ff}
.time{color:#ddd;font-weight:400;margin-left:6px}
.name{margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#cfd6e4}
.sub{color:#8f9bad;font-size:12px;margin-top:3px}
.alts{color:#d1b26f;font-size:12px;margin-top:5px}
</style>
</head>
<body>
<h1>${escapeHtml(title || '年度高光时刻选片')}</h1>
<div class="summary">${formatTimestamp(startMs, 'minute')} ~ ${formatTimestamp(endMs, 'minute')} · 主选 ${shots.length} 张 · 目标 ${targetShots} 镜头 · 成片约 ${durationSec || '?'} 秒 · 按拍摄时间从早到晚<br>${escapeHtml(coverageSummaryText(coverage))}<br>${escapeHtml(diversitySummaryText(diversity))}</div>
<div class="grid">
${cards}
</div>
</body>
</html>`;
  writeText(file, html);
}

function writeStoryboardMd(file, data) {
  const { shots, alternatives, coverage, diversity } = data;
  const startMs = data.startMs !== undefined ? data.startMs : (data.range && data.range.startMs);
  const endMs = data.endMs !== undefined ? data.endMs : (data.range && data.range.endMs);
  const lines = [];
  lines.push('# 年度高光时刻选片\n');
  lines.push(`时间范围：${formatTimestamp(startMs, 'minute')} ~ ${formatTimestamp(endMs, 'minute')}\n`);
  lines.push(`主选：${shots.length} 张，按拍摄时间从早到晚。\n`);
  if (coverage) {
    lines.push('## 时段覆盖\n');
    lines.push(`- 要求：${String(coverage.startHour).padStart(2, '0')}:00-${String(coverage.endHour).padStart(2, '0')}:00 每小时至少一张`);
    lines.push(`- 结果：${coverage.coveredSlots}/${coverage.totalSlots} 小时有素材`);
    if (coverage.missingHours && coverage.missingHours.length) {
      lines.push(`- 缺口：${coverage.missingHours.map((h) => hourLabel(h)).join('、')}`);
    } else {
      lines.push('- 缺口：无');
    }
    lines.push('');
  }
  if (diversity) {
    lines.push('## 日期分布\n');
    lines.push(`- 拍摄日：${diversity.distinctDays} 天`);
    lines.push(`- 覆盖月份：${diversity.distinctMonths} 个月`);
    lines.push(`- 每月张数：${Object.entries(diversity.byMonth || {}).map(([m, n]) => `${m} ${n}`).join('，')}`);
    if (diversity.relaxedDateSlots || diversity.relaxedDateExtras) {
      lines.push(`- 因素材限制放宽同日限制：时段 ${diversity.relaxedDateSlots || 0} 张，补位 ${diversity.relaxedDateExtras || 0} 张`);
    }
    lines.push('');
  }
  lines.push('| # | 拍摄时间 | 尺寸 | 评分 | 设备 | 文件 | 备选 |');
  lines.push('|---:|---|---:|---:|---|---|---|');
  for (const s of shots) {
    const alts = alternatives[s.index] || [];
    lines.push(`| ${String(s.index).padStart(2, '0')} | ${formatTimestamp(s.capturedMs, 'minute')} | ${s.width || '?'}×${s.height || '?'} | ${s.score == null ? '-' : s.score} | ${s.device || ''} | ${s.relPath} | ${alts.map((a) => `#${a.index}`).join(' ')} |`);
  }
  lines.push('\n更换主选：把 `--pick` 改成你想要的编号，例如 `--pick 1,3,5-8`，再运行 `render`。\n');
  writeText(file, lines.join('\n'));
}

function writeOrderFile(file, shots) {
  const lines = shots.map((s) => s.absPath || s.relPath || s.name);
  writeText(file, lines.join('\n') + '\n');
}

function secondsOfDay(ms) {
  const d = new Date(ms);
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

function orderShots(list, mode) {
  const arr = list.slice();
  if (mode === 'date') {
    arr.sort((a, b) => a.capturedMs - b.capturedMs);
    return arr;
  }
  // 一天叙事：以 24 小时内最早的非 0 点时间作起点，0 点素材固定在片尾收尾
  const daySec = 24 * 3600;
  const seconds = arr.map((s) => secondsOfDay(s.capturedMs));
  const starts = seconds.filter((v) => v >= 3600);
  const baseline = starts.length ? Math.min.apply(null, starts) : 0;
  const keyOf = (v) => (v < 3600 ? daySec + v : (v - baseline + daySec) % daySec);
  arr.sort((a, b) => keyOf(secondsOfDay(a.capturedMs)) - keyOf(secondsOfDay(b.capturedMs)));
  return arr;
}

function groupCandidatesByHour(candidates, startHour, endHour) {
  const groups = new Map();
  for (const rec of candidates) {
    const h = new Date(rec.capturedMs).getHours();
    if (h < startHour || h >= endHour) continue;
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(rec);
  }
  for (const list of groups.values()) list.sort((a, b) => (b.score || 0) - (a.score || 0));
  return groups;
}

function showList(list, limit) {
  return limit > 0 ? list.slice(0, limit) : list;
}

function writeCandidatesMd(file, selection, candidates, limit) {
  const cov = selection.coverage || {};
  const startHour = cov.startHour !== undefined ? cov.startHour : 6;
  const endHour = cov.endHour !== undefined ? cov.endHour : 24;
  const picked = new Set(selection.shots.map((s) => s.index));
  const groups = groupCandidatesByHour(candidates, startHour, endHour);
  const lines = [];
  lines.push('# 候选照片清单（按小时分组，供用户选片）\n');
  if (selection.range) {
    lines.push(`时间范围：${formatTimestamp(selection.range.startMs, 'minute')} ~ ${formatTimestamp(selection.range.endMs, 'minute')}\n`);
  }
  lines.push('每行格式：编号 | 拍摄时间 | 评分 | 文件。⭐ 表示当前已入选。');
  lines.push('用户报编号后，用 `--pick 6,23,88-90` 重新选片即可替换。默认展示每小时全部候选，可用 `--candidates-limit <n>` 限制每小时的展示数量。\n');
  for (const h of Array.from(groups.keys()).sort((a, b) => a - b)) {
    const list = groups.get(h);
    lines.push(`## ${pad2(h)}:00 时段（候选 ${list.length} 张）\n`);
    for (const rec of showList(list, limit)) {
      const mark = picked.has(rec.index) ? '⭐' : '　';
      lines.push(`${mark} #${rec.index} | ${formatTimestamp(rec.capturedMs, 'minute')} | ${rec.score == null ? '-' : Math.round(rec.score)} | ${rec.relPath}`);
    }
    if (limit > 0 && list.length > limit) lines.push(`…另有 ${list.length - limit} 张未列出（--candidates-limit 0 可展示全部）`);
    lines.push('');
  }
  writeText(file, lines.join('\n'));
}

function writeCandidatesHtml(file, selection, candidates, limit) {
  const cov = selection.coverage || {};
  const startHour = cov.startHour !== undefined ? cov.startHour : 6;
  const endHour = cov.endHour !== undefined ? cov.endHour : 24;
  const picked = new Set(selection.shots.map((s) => s.index));
  const groups = groupCandidatesByHour(candidates, startHour, endHour);
  const sections = Array.from(groups.keys()).sort((a, b) => a - b).map((h) => {
    const list = groups.get(h);
    const shown = showList(list, limit);
    const cards = shown.map((rec) => {
      const url = imageUrl(rec);
      const cls = picked.has(rec.index) ? 'card picked' : 'card';
      return `<article class="${cls}">
  <div class="thumb">${url ? `<img src="${escapeHtml(url)}" loading="lazy" alt="">` : '<div class="ph">无缩略图</div>'}</div>
  <div class="meta"><b>#${rec.index}</b> <span>${formatTimestamp(rec.capturedMs, 'minute')}</span> <span class="score">${rec.score == null ? '-' : Math.round(rec.score)}</span></div>
  <div class="name">${escapeHtml(rec.relPath)}</div>
</article>`;
    }).join('\n');
    const shownNote = limit > 0 && list.length > limit ? `（显示前 ${limit} 张）` : '';
    return `<section><h2>${pad2(h)}:00 时段 <small>候选 ${list.length} 张${shownNote}</small></h2>
<div class="grid">
${cards}
</div></section>`;
  }).join('\n');
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>候选照片清单</title>
<style>
body{font-family:system-ui,"Microsoft YaHei",sans-serif;margin:0;padding:24px;background:#101114;color:#eee}
h1{font-size:20px;margin:0 0 6px}
.summary{color:#aaa;font-size:13px;margin-bottom:18px;line-height:1.7}
h2{font-size:16px;margin:26px 0 10px;border-left:4px solid #4ea1ff;padding-left:10px}
h2 small{color:#888;font-weight:400;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.card{background:#1a1c21;border-radius:10px;overflow:hidden;border:1px solid #262a31}
.card.picked{border-color:#ffcc4d;box-shadow:0 0 0 1px #ffcc4d inset}
.thumb{aspect-ratio:4/3;background:#000;display:flex;align-items:center;justify-content:center}
.thumb img{width:100%;height:100%;object-fit:cover}
.ph{color:#666;font-size:12px}
.meta{display:flex;gap:8px;align-items:center;padding:8px 10px 2px;font-size:13px}
.meta .score{margin-left:auto;color:#8fd18f}
.name{padding:2px 10px 10px;font-size:11px;color:#999;word-break:break-all}
</style>
</head>
<body>
<h1>候选照片清单（按小时分组）</h1>
<div class="summary">⭐ 金色边框 = 当前已入选。把想换的编号报给 AI，用 --pick 重新生成。<br>${escapeHtml(coverageSummaryText(selection.coverage))}</div>
${sections}
</body>
</html>`;
  writeText(file, html);
}

async function selectShots(options) {
  const opts = options || {};
  const candidates = opts.candidates || [];
  if (!candidates.length) throw new Error('没有可用的候选照片');
  const targetShots = Math.max(1, Math.min(60, Number(opts.targetShots || 22)));
  const startMs = Number(opts.startMs);
  const endMs = Number(opts.endMs);
  const ffmpeg = opts.ffmpeg;
  log(`开始评分 ${candidates.length} 张候选${opts.skipScore ? '（跳过 ffmpeg，使用元数据评分）' : ''}`);
  await scoreCandidates(candidates, {
    ffmpeg,
    skipScore: opts.skipScore,
    scoreConcurrency: opts.scoreConcurrency || 6,
    onProgress: (done, total) => log(`评分进度 ${done}/${total}`)
  });

  const coverageStartHour = opts.coverageStartHour !== undefined ? Number(opts.coverageStartHour) : 6;
  const coverageEndHour = opts.coverageEndHour !== undefined ? Number(opts.coverageEndHour) : 24;
  const coveragePolicy = opts.coveragePolicy || 'warn';
  const coverageMode = opts.coverageMode || 'hour';
  let picked;
  let coverage = null;
  let diversity = null;
  if (opts.pick) {
    picked = parsePick(opts.pick, candidates);
    log(`按用户指定选片 ${picked.length} 张`);
    const cov = analyzeHourCoverage(candidates, coverageStartHour, coverageEndHour);
    coverage = Object.assign({ policy: coveragePolicy }, cov, {
      slots: cov.slots.map((s) => ({
        hour: s.hour,
        label: s.label,
        count: s.count,
        best: s.best ? { index: s.best.index, name: s.best.name, capturedAt: s.best.capturedAt, score: s.best.score } : null
      }))
    });
    if (!cov.complete) {
      const labels = cov.missingHours.map((h) => hourLabel(h)).join('、');
      log(`警告：候选素材在 ${labels} 没有照片；用户指定选片可能无法覆盖全天候时段。`);
    }
    diversity = diversityStats(picked);
  } else if (coverageMode === 'off') {
    picked = pickByBuckets(candidates, targetShots, startMs, endMs);
    const cov = analyzeHourCoverage(candidates, coverageStartHour, coverageEndHour);
    coverage = Object.assign({ policy: 'off' }, cov, {
      slots: cov.slots.map((s) => ({
        hour: s.hour,
        label: s.label,
        count: s.count,
        best: s.best ? { index: s.best.index, name: s.best.name, capturedAt: s.best.capturedAt, score: s.best.score } : null
      }))
    });
    diversity = diversityStats(picked);
    log(`自动选片 ${picked.length} 张（${targetShots} 个年度时间桶，已关闭时段覆盖优先，按主题自由选片）`);
  } else {
    const result = pickByHourCoverage(candidates, targetShots, {
      coverageStartHour,
      coverageEndHour,
      coveragePolicy
    });
    picked = result.selected;
    coverage = result.coverage;
    diversity = result.diversity;
    log(`自动选片 ${picked.length} 张（先覆盖 ${coverageStartHour}:00-${coverageEndHour}:00，再按评分补足；${diversity.distinctDays} 个拍摄日 / ${diversity.distinctMonths} 个月）`);
  }
  const orderMode = opts.orderMode || 'clock';
  picked = orderShots(picked, orderMode);
  const alternatives = buildAlternatives(picked, candidates, 60 * 60 * 1000);

  const selection = {
    generatedAt: new Date().toISOString(),
    source: opts.source || '',
    root: opts.root || '',
    theme: opts.theme || 'day',
    shotSeconds: opts.shotSeconds || 1.2,
    durationSec: opts.duration || 30,
    motion: opts.motion || 'none',
    range: { startMs, endMs, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
    targetShots,
    coverage,
    diversity,
    selectedCount: picked.length,
    shots: picked.map((rec, i) => ({
      order: i + 1,
      index: rec.index,
      capturedMs: rec.capturedMs,
      capturedAt: rec.capturedAt,
      timeDisplay: formatTimestamp(rec.capturedMs, 'minute'),
      source: rec.source,
      fid: rec.fid || undefined,
      absPath: rec.absPath || undefined,
      relPath: rec.relPath,
      name: rec.name,
      size: rec.size,
      width: rec.width,
      height: rec.height,
      make: rec.make || '',
      model: rec.model || '',
      device: rec.device,
      deviceReason: rec.deviceReason,
      timeSource: rec.timeSource,
      timeEstimated: rec.timeEstimated,
      score: rec.score,
      scoreMode: rec.scoreMode,
      blur: rec.blur,
      yavg: rec.yavg
    })),
    alternatives
  };

  if (opts.outDir) {
    ensureDir(opts.outDir);
    const jsonFile = path.join(opts.outDir, 'selection.json');
    const mdFile = path.join(opts.outDir, 'storyboard.md');
    const htmlFile = path.join(opts.outDir, 'storyboard.html');
    const orderFile = path.join(opts.outDir, 'selection-order.txt');
    writeJson(jsonFile, selection);
    writeStoryboardMd(mdFile, selection);
    writeStoryboardHtml(htmlFile, selection);
    writeOrderFile(orderFile, picked);
    const candidatesLimit = opts.candidatesLimit !== undefined ? Number(opts.candidatesLimit) : 0;
    writeCandidatesMd(path.join(opts.outDir, 'candidates.md'), selection, candidates, candidatesLimit);
    writeCandidatesHtml(path.join(opts.outDir, 'candidates.html'), selection, candidates, candidatesLimit);
    log(`已写入选片：${jsonFile}`);
    log(`候选清单：${path.join(opts.outDir, 'candidates.html')}`);
    log(`故事板：${htmlFile}`);
  }

  return selection;
}

module.exports = {
  parsePick,
  scoreOne,
  scoreCandidates,
  pickByBuckets,
  analyzeHourCoverage,
  pickByHourCoverage,
  buildAlternatives,
  orderShots,
  selectShots,
  writeStoryboardHtml,
  writeStoryboardMd,
  writeCandidatesMd,
  writeCandidatesHtml
};
