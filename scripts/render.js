'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ensureDir, rmrf, writeText, run, formatTimestamp, log, resolveFont } = require('./util');
const sfxLib = require('./sfx-lib');

function uniqueOutputPath(file, overwrite) {
  if (overwrite || !fs.existsSync(file)) return file;
  const dir = path.dirname(file);
  const ext = path.extname(file);
  const base = path.basename(file, ext);
  for (let i = 2; i < 1000; i++) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`无法生成不重复的输出文件名：${file}`);
}

function numberOr(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function probeVideo(ffprobe, file) {
  const res = run(ffprobe, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,duration',
    '-show_entries', 'format=duration',
    '-of', 'json', file
  ]);
  const data = JSON.parse(res.stdout || '{}');
  const stream = (data.streams && data.streams[0]) || {};
  const duration = Number(stream.duration || (data.format && data.format.duration) || 0);
  return {
    width: stream.width || 0,
    height: stream.height || 0,
    fps: stream.r_frame_rate || '',
    duration: Number.isFinite(duration) ? Number(duration.toFixed(3)) : 0
  };
}

function runFfmpeg(ffmpeg, args, options) {
  const opts = options || {};
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, {
      cwd: opts.cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let lastProgress = 0;
    child.stdout.on('data', (d) => {
      const text = d.toString();
      stdout += text;
      if (opts.onProgress) {
        const lines = text.split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^out_time_(?:ms|us)=(\d+)/);
          if (m) {
            const sec = Number(m[1]) / 1e6;
            if (sec - lastProgress >= 1) {
              lastProgress = sec;
              opts.onProgress(sec);
            }
          }
        }
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 2 * 1024 * 1024) stderr = stderr.slice(-1024 * 1024);
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`ffmpeg 渲染失败 (exit ${code}): ${stderr.trim().slice(-3000)}`));
    });
  });
}

function buildFilterScript(shots, options) {
  const opts = options;
  const W = opts.width;
  const H = opts.height;
  const fps = opts.fps;
  const xfade = opts.xfade;
  const motion = opts.motion || 'none';
  const wm = opts.watermark || null;
  const wmCount = wm ? (wm.left ? 1 : 0) + (wm.right ? 1 : 0) : 0;
  const lines = [];

  // 水印输入流：先统一缩放 / 调透明度，再按镜头数分发，避免每个镜头重复处理
  if (wm) {
    const wmLIdx = shots.length;
    const wmRIdx = wmLIdx + (wm.left ? 1 : 0);
    if (wm.left) {
      const head = `[${wmLIdx}:v]scale=${wm.leftWidth}:-1,format=rgba,colorchannelmixer=aa=${wm.opacity}`;
      if (shots.length > 1) {
        lines.push(`${head},split=${shots.length}${shots.map((_, i) => `[wmL${i}]`).join('')}`);
      } else {
        lines.push(`${head}[wmL0]`);
      }
    }
    if (wm.right) {
      const head = `[${wmRIdx}:v]scale=${wm.rightWidth}:-1,format=rgba,colorchannelmixer=aa=${wm.opacity}`;
      if (shots.length > 1) {
        lines.push(`${head},split=${shots.length}${shots.map((_, i) => `[wmR${i}]`).join('')}`);
      } else {
        lines.push(`${head}[wmR0]`);
      }
    }
  }

  for (let i = 0; i < shots.length; i++) {
    const frames = shots[i].frames;
    const denom = Math.max(1, frames - 1);
    const centerX = "'iw/2-(iw/zoom/2)'";
    const centerY = "'ih/2-(ih/zoom/2)'";
    let z;
    let x;
    let y;
    if (motion === 'none') {
      z = "'1'";
      x = centerX;
      y = centerY;
    } else if (motion === 'push') {
      z = `'min(1+${(0.08 / denom).toFixed(6)}*on,1.08)'`;
      x = centerX;
      y = centerY;
    } else if (motion === 'pull') {
      z = `'max(1.08-${(0.08 / denom).toFixed(6)}*on,1.0)'`;
      x = centerX;
      y = centerY;
    } else if (motion === 'punch') {
      const punchFrames = Math.max(1, Math.round(0.3 * fps));
      z = `'max(1.10-${(0.10 / punchFrames).toFixed(6)}*on,1.0)'`;
      x = centerX;
      y = centerY;
    } else {
      const mode = i % 5;
      if (mode === 0) {
        z = "'min(zoom+0.0016,1.10)'";
        x = centerX;
        y = centerY;
      } else if (mode === 1) {
        z = "'max(1.10-0.0016*on,1.0)'";
        x = centerX;
        y = centerY;
      } else if (mode === 2) {
        z = "'min(zoom+0.0016,1.10)'";
        x = `'(iw-iw/zoom)*on/${denom}'`;
        y = centerY;
      } else if (mode === 3) {
        z = "'min(zoom+0.0016,1.10)'";
        x = `'(iw-iw/zoom)*(1-on/${denom})'`;
        y = centerY;
      } else {
        z = "'min(zoom+0.0016,1.10)'";
        x = centerX;
        y = `'(ih-ih/zoom)*on/${denom}'`;
      }
    }
    const hasDraw = opts.timestampMode !== 'off';
    let drawExpr = '';
    if (hasDraw) {
      const tsX = opts.timestampPos === 'right' ? 'w-tw-48' : '48';
      drawExpr = `drawtext=fontfile=font.ttf:textfile=${shots[i].textFile}:fontcolor=white:fontsize=42:box=1:boxcolor=black@0.45:boxborderw=14:x=${tsX}:y=64`;
      if (i > 0) drawExpr += `:enable='gte(t,${xfade})'`;
    }
    // 固定机位直接复制首帧，跳过 zoompan 的逐帧缩放，减少耗时和重采样损耗
    const motionChain = motion === 'none'
      ? `loop=loop=${frames - 1}:size=1:start=0,setpts=N/(${fps}*TB)`
      : `zoompan=z=${z}:x=${x}:y=${y}:d=${frames}:s=${W}x${H}:fps=${fps}`;

    if (opts.fit === 'crop') {
      // 方案 B：先铺满裁切并做运镜，再贴水印，最后画时间戳
      const base = `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
      if (!wm) {
        lines.push(`${base},${motionChain}${hasDraw ? ',' + drawExpr : ''}[v${i}]`);
        continue;
      }
      lines.push(`${base},${motionChain}[base${i}]`);
      let src = `base${i}`;
      const leftOut = wm.right ? `wmA${i}` : (hasDraw ? `wmT${i}` : `v${i}`);
      lines.push(`[${src}][wmL${i}]overlay=x=${wm.margin}:y=H-h-${wm.margin}[${leftOut}]`);
      src = leftOut;
      if (wm.right) {
        const rightOut = hasDraw ? `wmB${i}` : `v${i}`;
        lines.push(`[${src}][wmR${i}]overlay=x=W-w-${wm.margin}:y=H-h-${wm.margin}[${rightOut}]`);
        src = rightOut;
      }
      if (hasDraw) lines.push(`[${src}]${drawExpr}[v${i}]`);
    } else {
      // 模糊填充：水印贴在原照片前景层，无论原图比例如何都锁死在照片自身的左下/右下角
      lines.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:4[bg${i}]`);
      lines.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg${i}]`);
      let fg = `fg${i}`;
      if (wm) {
        const leftOut = wm.right ? `fgA${i}` : `fgw${i}`;
        lines.push(`[${fg}][wmL${i}]overlay=x=${wm.margin}:y=H-h-${wm.margin}[${leftOut}]`);
        fg = leftOut;
        if (wm.right) {
          lines.push(`[${fg}][wmR${i}]overlay=x=W-w-${wm.margin}:y=H-h-${wm.margin}[fgw${i}]`);
          fg = `fgw${i}`;
        }
      }
      lines.push(`[bg${i}][${fg}]overlay=(W-w)/2:(H-h)/2,${motionChain}${hasDraw ? ',' + drawExpr : ''}[v${i}]`);
    }
  }

  let last = 'v0';
  for (let i = 1; i < shots.length; i++) {
    const offset = opts.offsets ? opts.offsets[i - 1] : i * (opts.clipDuration - xfade);
    const out = `x${i}`;
    lines.push(`[${last}][v${i}]xfade=transition=fade:duration=${xfade}:offset=${offset.toFixed(3)}[${out}]`);
    last = out;
  }
  const fadeOutStart = Math.max(0, opts.totalDuration - 0.5);
  lines.push(`[${last}]fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.5[vout]`);

  const audioOuts = [];
  let inputIndex = shots.length + wmCount;
  let musicIdx = -1;
  let sfxIdx = -1;
  if (opts.music) musicIdx = inputIndex++;
  if (opts.sfx) sfxIdx = inputIndex++;
  if (musicIdx >= 0) {
    const fadeOutAudio = Math.max(0, opts.totalDuration - 1.2);
    lines.push(`[${musicIdx}:a]atrim=0:${opts.totalDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${opts.bgmVolume},afade=t=in:st=0:d=1,afade=t=out:st=${fadeOutAudio.toFixed(3)}:d=1.2[abgm]`);
    audioOuts.push('[abgm]');
  }
  if (sfxIdx >= 0) {
    lines.push(`[${sfxIdx}:a]atrim=0:${opts.totalDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${opts.sfxVolume}[asfx]`);
    audioOuts.push('[asfx]');
  }
  if (audioOuts.length === 1) {
    lines.push(`${audioOuts[0]}anull[aout]`);
  } else if (audioOuts.length > 1) {
    lines.push(`${audioOuts.join('')}amix=inputs=${audioOuts.length}:duration=first:normalize=0[aout]`);
  }
  return lines.join(';\n') + ';\n';
}

async function renderVideo(options) {
  const opts = options || {};
  const shots = opts.shots || [];
  if (!shots.length) throw new Error('没有镜头可渲染');
  const ffmpeg = opts.ffmpeg;
  const ffprobe = opts.ffprobe;
  if (!ffmpeg || !ffprobe) throw new Error('渲染需要 ffmpeg/ffprobe');

  const width = Number(opts.width || 1080);
  const height = Number(opts.height || 1620);
  const fps = Number(opts.fps || 30);
  const duration = Number(opts.duration || 30);
  const xfade = Math.max(0.1, Number(opts.xfade || 0.25));
  const timestampMode = opts.timestampMode || 'clock';
  const timestampPos = opts.timestampPos === 'right' ? 'right' : 'left';
  const fit = opts.fit === 'crop' ? 'crop' : 'blur';
  const motion = ['none', 'push', 'pull', 'punch', 'auto'].includes(opts.motion) ? opts.motion : 'none';
  const music = opts.music || '';
  const bgmVolume = opts.bgmVolume === undefined ? 0.8 : Number(opts.bgmVolume);
  const sfxVolume = opts.sfxVolume === undefined ? 0.45 : Number(opts.sfxVolume);
  const targetShots = shots.length;

  const watermarkMode = opts.watermarkMode === undefined || opts.watermarkMode === null || opts.watermarkMode === ''
    ? 'both'
    : String(opts.watermarkMode).trim().toLowerCase();
  if (!['both', 'left', 'off'].includes(watermarkMode)) {
    throw new Error('水印模式只能是 both（双水印）、left（仅左下角）或 off（关闭水印）');
  }
  const watermarkScale = numberOr(opts.watermarkScale, 0.075);
  if (!(watermarkScale >= 0.03 && watermarkScale <= 0.35)) {
    throw new Error('--watermark-scale 应在 0.03 ~ 0.35 之间（默认 0.075）');
  }
  const watermarkMargin = numberOr(opts.watermarkMargin, 24);
  if (!(watermarkMargin >= 0)) {
    throw new Error('--watermark-margin 应为不小于 0 的像素值（默认 24）');
  }
  const watermarkOpacity = numberOr(opts.watermarkOpacity, 0.9);
  if (!(watermarkOpacity >= 0.05 && watermarkOpacity <= 1)) {
    throw new Error('--watermark-opacity 应在 0.05 ~ 1.0 之间（默认 0.9）');
  }
  const wmLeftEnabled = watermarkMode === 'both' || watermarkMode === 'left';
  const wmRightEnabled = watermarkMode === 'both';
  const wmLeftPath = path.resolve(opts.watermarkLeft || path.join(__dirname, '..', 'assets', 'watermark-left.png'));
  const wmRightPath = path.resolve(opts.watermarkRight || path.join(__dirname, '..', 'assets', 'watermark-right.png'));
  if (wmLeftEnabled && !fs.existsSync(wmLeftPath)) {
    throw new Error(`左下水印文件不存在：${wmLeftPath}；可用 --watermark-left 指定图片，或用 --watermark off 关闭水印`);
  }
  if (wmRightEnabled && !fs.existsSync(wmRightPath)) {
    throw new Error(`右下水印文件不存在：${wmRightPath}；可用 --watermark-right 指定图片，或用 --watermark off 关闭水印`);
  }
  const watermark = wmLeftEnabled ? {
    left: true,
    right: wmRightEnabled,
    leftWidth: Math.max(8, Math.round(width * watermarkScale * 0.72)),
    rightWidth: Math.max(8, Math.round(width * watermarkScale * 2.6)),
    opacity: watermarkOpacity,
    margin: watermarkMargin
  } : null;

  const cutTimes = Array.isArray(opts.cutTimes) && opts.cutTimes.length ? opts.cutTimes.map(Number) : null;
  let clipDuration = 0;
  let totalDuration = 0;
  let shotFrames = null;
  let offsets = null;
  let beatOffsets = null;
  if (cutTimes) {
    if (cutTimes.length !== targetShots - 1) {
      throw new Error(`--cuts 需要 ${targetShots - 1} 个切镜时刻（镜头数 ${targetShots}），实际 ${cutTimes.length} 个`);
    }
    for (let i = 0; i < cutTimes.length; i++) {
      if (!Number.isFinite(cutTimes[i]) || cutTimes[i] <= 0) throw new Error('--cuts 的切镜时刻必须是正数（秒）');
      if (i > 0 && cutTimes[i] - cutTimes[i - 1] <= xfade) {
        throw new Error(`--cuts 相邻切点间隔必须大于交叉溶解时长 ${xfade}s`);
      }
    }
    const lastCut = cutTimes[cutTimes.length - 1];
    const tailInterval = cutTimes.length > 1 ? lastCut - cutTimes[cutTimes.length - 2] : Math.max(1, lastCut);
    const wantedTotal = Number(opts.totalDuration) > lastCut + xfade ? Number(opts.totalDuration) : lastCut + tailInterval;
    const durations = [cutTimes[0]];
    for (let i = 1; i < cutTimes.length; i++) durations.push(cutTimes[i] - cutTimes[i - 1] + xfade);
    durations.push(wantedTotal - lastCut + xfade);
    shotFrames = durations.map((d) => Math.max(2, Math.round(d * fps) + 2));
    offsets = cutTimes.map((s) => Math.max(0, s - xfade));
    beatOffsets = [0].concat(cutTimes);
    totalDuration = wantedTotal;
  } else {
    const targetTotalFrames = Math.max(targetShots * 2, Math.round((duration + (targetShots - 1) * xfade) * fps));
    const baseFrames = Math.floor(targetTotalFrames / targetShots);
    const extraFrames = targetTotalFrames - baseFrames * targetShots;
    if (!(baseFrames / fps > xfade)) {
      throw new Error(`成片时长 ${duration}s 对 ${targetShots} 个镜头太短；请增大 --duration 或减少镜头数`);
    }
    // 逐镜头分配整数帧，避免统一取整把总长拉长
    shotFrames = Array.from({ length: targetShots }, (_, i) => baseFrames + (i < extraFrames ? 1 : 0));
    clipDuration = targetTotalFrames / targetShots / fps;
    offsets = [];
    beatOffsets = [0];
    let acc = 0;
    for (let i = 0; i < targetShots; i++) {
      if (i > 0) {
        const offset = Math.max(0, acc - i * xfade);
        offsets.push(offset);
        beatOffsets.push(offset + (timestampMode === 'off' ? 0 : xfade));
      }
      acc += shotFrames[i] / fps;
    }
    totalDuration = acc - (targetShots - 1) * xfade;
  }

  const outDir = path.resolve(opts.outDir || (opts.outFile ? path.dirname(path.resolve(opts.outFile)) : '.'));
  ensureDir(outDir);
  const workDir = path.resolve(opts.workDir || path.join(outDir, '.year-recap-work'));
  ensureDir(workDir);

  const sfxMode = opts.sfx === 'auto' ? 'auto' : (opts.sfx ? 'file' : 'off');
  let sfxPath = '';
  if (sfxMode === 'file') {
    sfxPath = path.resolve(opts.sfx);
    if (!fs.existsSync(sfxPath)) throw new Error(`音效文件不存在：${sfxPath}`);
  } else if (sfxMode === 'auto') {
    // 每张照片时间戳出现的那一刻正好一声滴答；首张从 0 开始
    sfxPath = path.join(workDir, 'ticks.wav');
    sfxLib.writeTickFile(sfxPath, { seconds: totalDuration + 0.2, offsets: beatOffsets });
    log(`音效已按镜头踩点：${shots.length} 声滴答` + (clipDuration ? `，间隔 ${(clipDuration - xfade).toFixed(3)}s` : '，按 --cuts 切镜时刻'));
  }

  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    if (!shot.absPath) throw new Error(`镜头 ${i + 1} 缺少本地文件，请先下载夸克素材`);
    shot.frames = shotFrames[i];
    shot.textFile = `ts_${String(i).padStart(3, '0')}.txt`;
    const text = timestampMode === 'off' ? '' : formatTimestamp(shot.capturedMs, timestampMode);
    writeText(path.join(workDir, shot.textFile), text);
  }

  if (timestampMode !== 'off') {
    const font = resolveFont(opts.font);
    if (!font) throw new Error('未找到可用字体，无法绘制时间戳；可以用 --font 指定 .ttf/.ttc');
    fs.copyFileSync(font, path.join(workDir, 'font.ttf'));
  }

  const filterScript = buildFilterScript(shots, {
    width, height, fps, xfade, clipDuration, totalDuration, offsets, motion,
    timestampMode, timestampPos, fit, music: !!music, bgmVolume, sfx: !!sfxPath, sfxVolume,
    watermark
  });
  writeText(path.join(workDir, 'filter.txt'), filterScript);

  const outFile = uniqueOutputPath(path.resolve(opts.outFile || path.join(outDir, 'year-recap.mp4')), opts.overwrite);
  const args = ['-hide_banner', '-y'];
  for (const shot of shots) args.push('-i', path.resolve(shot.absPath));
  if (wmLeftEnabled) args.push('-i', wmLeftPath);
  if (wmRightEnabled) args.push('-i', wmRightPath);
  if (music) {
    args.push('-stream_loop', '-1', '-i', path.resolve(music));
  }
  if (sfxPath) {
    if (sfxMode === 'file') args.push('-stream_loop', '-1');
    args.push('-i', path.resolve(sfxPath));
  }
  args.push('-filter_complex', filterScript);
  args.push('-map', '[vout]');
  if (music || sfxPath) args.push('-map', '[aout]');
  args.push('-t', totalDuration.toFixed(3));
  args.push('-r', String(fps));
  args.push('-c:v', 'libx264', '-preset', opts.preset || 'medium', '-crf', String(opts.crf || 18));
  args.push('-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  if (music || sfxPath) args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  else args.push('-an');
  args.push('-progress', 'pipe:1', '-nostats');
  args.push(outFile);

  const wmLabel = watermarkMode === 'off' ? '关闭' : (watermarkMode === 'left' ? '左下' : '左下+右下');
  log(`开始渲染：${shots.length} 个镜头，${cutTimes ? `按 ${cutTimes.length} 个卡点切镜` : `单片 ${clipDuration.toFixed(3)}s`}，总长 ${totalDuration.toFixed(3)}s，${width}x${height}@${fps}，${fit === 'crop' ? '2:3 裁切' : '模糊填充'}，运镜=${motion}，水印=${wmLabel}${sfxMode === 'auto' ? '，音效踩点' : ''}`);
  try {
    await runFfmpeg(ffmpeg, args, {
      cwd: workDir,
      onProgress: (sec) => log(`渲染进度 ${sec.toFixed(1)}/${totalDuration.toFixed(1)}s`)
    });
  } catch (err) {
    if (!opts.keepWork) log(`渲染失败，工作目录保留以便排查：${workDir}`);
    throw err;
  }

  const info = probeVideo(ffprobe, outFile);
  if (!opts.keepWork) rmrf(workDir);
  return {
    output: outFile,
    width: info.width,
    height: info.height,
    fps: info.fps,
    duration: info.duration,
    clipDuration,
    totalDuration,
    shots: shots.length,
    music: music || null,
    sfx: sfxPath || null,
    sfxSynced: sfxMode === 'auto',
    fit,
    watermark: watermarkMode,
    workDir: opts.keepWork ? workDir : null
  };
}

module.exports = {
  renderVideo,
  probeVideo,
  uniqueOutputPath
};
