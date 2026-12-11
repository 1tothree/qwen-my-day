# 常见问题（troubleshooting）

## 环境

### `未找到 ffmpeg/ffprobe`

- Windows：`winget install Gyan.FFmpeg`，或从 https://www.gyan.dev/ffmpeg/builds/ 下载后把 `bin` 加进 PATH。
- macOS：`brew install ffmpeg`；Linux：`sudo apt install ffmpeg`。
- 不想改 PATH 时设置环境变量：`FFMPEG_PATH=D:\Program Files\FFmpeg\bin\ffmpeg.exe`、`FFPROBE_PATH=...\ffprobe.exe`。
- 先跑 `node scripts/main.js probe` 确认检测结果。

注意：ffmpeg 9.x 已移除 `-filter_complex_script`，本 Skill 用内联 `-filter_complex` 传入滤镜图，无需额外处理。

### `未找到可用字体，无法绘制时间戳`

- 用 `--font "C:\Windows\Fonts\msyh.ttc"` 指定。
- 或 `--timestamp off` 关闭时间戳。
- 常见可用字体已内置探测：`arial.ttf`、`msyh.ttc`、`Helvetica.ttc`、`DejaVuSans.ttf`、`NotoSansCJK`。

### 时间戳显示成方块/乱码

字体不含中文或对应字形。改用系统字体（如 `msyh.ttc`）。默认 `--timestamp clock` 只显示 `13:00` 这类纯数字，正常不会乱码。

### 时间戳看不到 / 位置不对

默认在左上角、只显示整点。确认没有加 `--timestamp off`；想放到右上角用 `--timestamp-pos right`；想看日期用 `--timestamp minute`。

### 2:3 画面上下有模糊条

这是 `--fit blur` 的预期效果：照片 4:3 在 2:3 画布里完整显示，上下用模糊版补足。不想看到模糊条就用 `--fit crop` 直接裁切，代价是左右各裁掉约 1/4 构图。

## 渲染

### `zoompan` 报 `Undefined constant or missing '(' in 'undefined'` / `on/NaN`

每个镜头的帧数没有写入镜头数据。已修复（渲染前统一 `shot.frames = frames`）。如果自行改过代码，检查 `renderVideo()` 里是否正确赋值。

### 渲染失败后工作目录在哪里

默认失败时保留 `<输出目录>/.year-recap-work/`，里面有 `filter.txt`（完整滤镜图）和 `ts_*.txt`（时间戳文本），可据此定位。成功渲染后会自动清理；加 `--keep-work` 可强制保留。

### 成片时长和目标差 0.1 秒

镜头时长会按帧对齐（`frames / fps`），所以实际总长和 `--duration` 有不超过 1 帧的误差，属正常。

### 输出文件名变成 `year-recap (2).mp4`

默认不覆盖已有成片。想直接覆盖加 `--overwrite`。

## 扫描 / 选片

### 候选照片是 0

按顺序排查：
1. 时间范围是否正确（`--start` / `--end` 要含首尾两天）。
2. 是否被设备规则全部剔除：看 `scan.json` 的 `skipped.otherDevice`。如果是手机照片混进来被剔除，属预期；若夸克眼镜照片也被剔除，检查其分辨率是否在白名单内，必要时 `--device-res` 追加。
3. 是否都因无时间被跳过：看 `skipped.noTime`。HEIC 内部 EXIF 不解析，会走文件名/拍摄时间兜底。
4. 夸克源：确认目录路径正确，`quark-browse` 能列出文件。

### 选片偏向同一天

确认用默认 `--coverage-mode hour`，且不要 `--coverage-policy strict` 搭配过小的 `--target-shots`。选片会优先保证「每个拍摄日最多 1 张」，再补足；结果里 `relaxedDateExtras` 会记录被迫同日的数量。

### 某些小时没有素材

看 `selection.coverage.missingHours`。这是素材本身的缺口，不是 bug；应该明确告诉用户「XX:00 时段没有可用素材，这一时段比较困难」。素材够的话可以放宽容忍：把 `--coverage-start` 调晚或改用 `--coverage-mode off` 按月份等分。

### 目标镜头数少于 18 但覆盖了 18 个小时

`coverage.coveredSlots` 表示「有素材的小时数」，`selectedSlots` 表示「实际入片的小时数」。想每个小时都入片，把 `--target-shots` 设到 ≥ 18；想严格保证，加 `--coverage-policy strict`。

### 被去重的照片是不是误删了

去重规则：同 stem（去掉 `(1)`/`_roll`/`_pitch`/`_c` 后缀）保留文件最大的一张；同一秒保留最大的一张。若确认有误删，可在 `scan.json` 里核对 `rejectReason`（`duplicate-stem` / `duplicate-second`）。

### 文件名里的时间解析不对

支持常见格式：`IMG_20250101_120000_000`、`2026_05_27_15_48_IMG_1569`、`20250101120000000_c`（14 位时间+毫秒）、`2025-01-01 12:00:00`、纯日期等。若文件名完全无时间，会依次退回夸克拍摄时间、上传时间、文件 mtime（并标记为「估计」）。

## 夸克相关

### `-103 未登录` / `Unauthorized`

夸克尚未授权。处理方式：
1. 优先：让用户对千问办公说「登录夸克网盘」，由官方 `quarkclouddrive` 技能完成授权。
2. 或用户提供 token：`node scripts/main.js quark-login --token <token>`（提醒不要在公开聊天里贴 token）。
3. 不要循环重试登录。

### 分享链接里的文件下载失败

默认走直连下载：技能先列分享详情，再按 fid 逐个下载到本机临时目录，不写网盘。若提示「分享文件无法直接下载」：

- 先确认链接没过期、提取码正确、分享里确实有文件；
- 官方 CLI 对部分**他人分享**可能只开放转存、不开放直连下载；此时技能会停下来提示，不会擅自转存；
- 你同意占用网盘空间时，才加 `--share-save-dir <空目录>`（或 `--share-save-fid <fid>`）走转存兜底；
- 不想转存就让对方直接把照片发给你，或让对方打包后再分享。

自己的分享通常可以直接下载，不需要转存；遇到 `41017` 说明当前走的是转存兜底，去掉 `--share-save-dir` 让技能先试直连即可。

### 转存兜底时报“文件名含有非法字符”/ 目录解析错

只有在使用 `--share-save-dir` 转存兜底时才会遇到。Windows 命令行传中文参数可能被编码破坏（日志里会看到目录名变成乱码或只剩 `C:`）。另外在 **Git Bash** 里，以 `/` 开头的参数会被自动转换成 Windows 路径（如 `/queen-my-day-import` → `C:/Program Files/Git/queen-my-day-import`），同样会触发「创建文件夹 C:」和 `14012 bad file name`。处理顺序：

1. 转存目录改用**根目录下的英文名**，且不要写开头的 `/`，如 `queen-my-day-import`；需要时设置 `MSYS_NO_PATHCONV=1`；
2. 或直接给 fid：`--share-save-fid <fid>`；
3. 在网盘根目录建文件夹必须显式带父目录 fid `0`，本 Skill 已处理；若报目录不存在，先用 `quark-browse --fid 0` 确认根目录可见。

### 转存兜底后目录是空的

- 确认链接没过期、提取码正确、分享里确实有文件；
- 转存有延迟时，稍等片刻，改用 `--src-quark-fid <fid>` 直接按目录取材；
- 目录非空会被拒绝：换一个空目录，或直接用 `--src-quark-fid` 复用已转存的目录。

`saveas` 会把分享里的文件复制进你的网盘，占用空间；本 Skill 不删除、不移动这些副本，需要清理时请自己在夸克 App/网页端操作。这也是为什么默认优先直连下载。

### `找不到官方 quark-drive.cjs`

- 确认已安装官方「夸克网盘」技能。
- 或用 `--quark-cli <path>` 指定。
- 本 Skill 只调用 CLI，不读取其源码。

### 云端扫描很慢 / 超时

- 官方 CLI 每列一个目录（`browse --all`）约 20-30 秒，递归目录越多越慢。
- 默认路径只扫「我的备份 > 来自：Quark Glasses <型号> 备份」这两个目录，各列一次即可；不要改成遍历整个 `我的备份`（里面混着手机/PC 备份）。
- 用户明确指定其他目录时才可以扫其他目录。

### `browse` 有输出但拿不到全量文件

官方 CLI 的 `browse --all` / `search` 会把完整结果写进 artifact JSONL，stdout 里只是摘要。本 Skill 的 `quark.js` 已从 artifact 读取全量条目；若自行改造，注意别只解析 stdout。

### `--out-local` 路径不存在或不可写

确认盘符和目录存在，并有写入权限；Skill 会自动创建不存在的本地目录。需要跨设备交付时用 `--out-quark` 上传到夸克目录。

### 上传报错 / 目录不存在

`--out-quark "年度回顾/2026"` 这类多级路径会自动逐级创建。若仍失败，先用 `quark-browse` 确认父目录可写，再检查账号空间是否已满。

## BGM

### `请用 --music 指定用户提供的 BGM`

这是刻意的：BGM 必须由用户提供以规避版权。不要自动配乐；用户明确不要音乐时加 `--no-music`。

### BGM 长度不够 / 太长

BGM 会自动循环并裁到成片总长，两端做淡入淡出，无需预处理。

### 秒表音效缺失 / 想换速度

`--sfx auto` 会在渲染时按镜头节奏现场合成滴答声（存到工作目录 `ticks.wav`），不依赖固定音频文件。`assets/stopwatch-tick.wav` 只是独立试听/预览用，丢了运行 `node scripts/sfx.js` 重新生成即可；想改独立文件的滴答速度用 `--interval`（0.5=每半秒一次，1=每秒一次）。音效太响/太轻用 `--sfx-volume` 调（默认 0.45）。

### 滴答声没有踩到照片切换

`--sfx auto` 的滴答对齐的是「每张照片时间戳出现的时刻」；如果改了 `--xfade`、`--duration` 或 `--timestamp off`，滴答节奏会自动跟着重算，无需手动调整。用 `--sfx <文件>` 时是普通循环播放，不会踩点。

## 其他

### 渲染很慢

- 22 镜头 1080×1920 约 1-3 分钟（取决于机器）。
- 想更快：`--preset veryfast`、降低 `--crf` 数值不变但画质略降可换 `--crf 20`。
- 渲染日志会按秒打印进度。

### 想改时间戳格式

`--timestamp hour`（`2026.05.02 15:00`）/ `minute`（默认）/ `second` / `off`。
