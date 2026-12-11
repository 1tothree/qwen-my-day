# 使用手册（usage）

## 1. 安装与运行环境

- 适用客户端：**桌面端**（需要本地 Node/ffmpeg 与文件访问）。官方支持千问办公（QwenWork）桌面端，技能存放目录为 `~/.qwenworkcn/skills/`（Windows：`C:\Users\<用户名>\.qwenworkcn\skills\`）。同时兼容其他遵循本地 Node.js 与技能目录规范的桌面 AI 办公/编程客户端，例如 WorkBuddy、Qoder / Q Code、OpenClaw / Codex、Antigravity 等——它们会各自检索自己 `skills` 目录下的夸克 CLI，把技能装到对应目录即可。网页端、钉钉入口、千问办公手机 App、千问 App 均不在本 Skill 的支持范围；其他客户端是否支持以各自官方说明为准。手机端只看成片（可让 PC 渲染后上传夸克目录）。
- 手动安装（官方文档：[技能-千问办公](https://help.aliyun.com/zh/qwenwork/skills-3)）：左侧导航「扩展」→「技能」→「安装技能」，上传 `SKILL.md` 及辅助文件；也可以把整个 `queen-my-day` 文件夹放进上述目录，或把 zip 解压到该目录（zip 顶层目录名即技能名）。
- 运行时只需要 **Node.js >= 18**；渲染需要 **ffmpeg / ffprobe**（建议 6.0 以上，9.x 已测试）。
- ffmpeg 检测顺序：环境变量 `FFMPEG_PATH` / `FFPROBE_PATH` → PATH → 常见安装路径（`C:\Program Files\ffmpeg\bin`、`D:\Program Files\FFmpeg\bin` 等）。

```bash
node scripts/main.js probe
```

输出包含 Node 版本、平台、ffmpeg/ffprobe 路径、可用字体、夸克 CLI 路径、默认输出目录。

## 2. 命令一览

| 命令 | 作用 |
| --- | --- |
| `probe` | 环境自检 |
| `probe-image` | 生成 App 图片显示测试卡 `app-image-test.jpg`（验证千问 App 能否展示技能生成的图片） |
| `scan` | 扫描素材，输出 `scan.json` |
| `select` | 评分选片，输出 `selection.json` / 故事板 |
| `render` | 按 `selection.json` 渲染成片 |
| `run` | scan → select →（夸克素材下载）→ render →（可选上传），一条命令跑完 |
| `quark-login` | token 登录夸克 |
| `quark-browse` | 浏览夸克目录（排查用） |
| `quark-upload` | 单独上传文件到夸克目录 |

## 3. 参数详解

### 3.0 需求对齐（先于扫描）

在扫描任何照片之前，先确认：

1. **主题**：默认「Queen My Day / 我的一天」（`--theme day`）——每小时至少一张、最早时间点开头、0 点收尾；用户指定其他主题时放宽每小时覆盖。
2. **时长与张数**：默认主题可不填时长，按素材量与 30 秒目标自适应；指定主题时先问时长，按 `张数 ≈ 时长 ÷ 单张节奏` 反推并建议用户选取数量。
3. **单张节奏**：默认 1.2 秒/张（约 4 声秒表滴答）；快节奏 0.6 秒，慢节奏 2.4 秒。
4. **运镜**：必须问一次固定机位还是动态。默认固定机位 `none`；`push` 慢推、`punch` 切点冲击；用户说「跟着主题走」用 `--motion theme`（动感/快节奏→`punch`，慢节奏/叙事/旅游/美食→`push`，Queen My Day→`none`）。
5. **画面填充（必须问一次）**：问用户 2:3 画面要「全画面 + 模糊背景」（`--fit blur`，照片完整显示、上下补模糊）还是「放大裁切铺满」（`--fit crop`，没有模糊边、但会裁掉部分构图）。用户没明确选择不要替他决定；说「你定」或不确定时用 `blur`，并在最终参数里告诉用户选了哪种。
6. **BGM / 输出**：BGM 由用户提供，并提醒按主题选节奏（动感 120-140 BPM，慢节奏/叙事 60-90，旅游/美食 90-120）；没有就 `--no-music`。再确认输出到本地还是夸克。
7. **水印**：成片默认带双水印（`--watermark both`），不需要单独询问；只有用户主动说「不要水印」「只留左下角」或要换自定义水印时才改。

### 3.1 素材来源

| 参数 | 说明 |
| --- | --- |
| `--src <dir>` | 本地素材目录（可指向单个文件） |
| `--src-quark <path>` | 夸克目录路径，如 `照片/夸克眼镜` |
| `--src-quark-fid <fid>` | 直接指定夸克目录 fid（跳过路径解析） |
| `--src-share <url>` | 夸克分享链接：直接下载到本地临时目录，不转存网盘 |
| `--share-passcode <code>` | 分享链接提取码 |
| `--share-save-dir <path>` | 仅当直连下载失败、且你同意先转存时使用：空目录，如 `queen-my-day-import` |
| `--share-save-fid <fid>` | 仅当直连下载失败、且你同意先转存时使用：目标目录 fid |
| `--quark-root-fid <fid>` | 路径解析的起始 fid，默认网盘根目录 |
| `--quark-cli <path>` | 手动指定官方 `quark-drive.cjs` |
| `--quark-max-depth <n>` | 夸克递归深度，默认 6 |
| `--quark-max-items <n>` | 夸克遍历文件上限，默认 50000 |

路径统一按「网盘根目录相对路径」写，**不要加开头的 `/`**：Git Bash 会把 `/queen-my-day-import` 转成 `C:/Program Files/Git/queen-my-day-import`，导致目录解析失败。需要时设置 `MSYS_NO_PATHCONV=1`。

`--src` 与 `--src-quark` 二选一。两者都不指定时，默认只扫夸克「文件 > 我的备份 > 来自：Quark Glasses <型号> 备份」下的目录，其他备份（手机、PC、分享转存等）一律不抓；单个目录列全量约 20-30 秒，因此不要改成遍历整个 `我的备份`。

`--src-share` 用于“用户在夸克 App 相册里人工选图 → 生成分享链接”的场景：技能先列出分享里的文件，再逐个下载到本机临时目录，然后按本地素材扫描和剪辑，**默认不转存网盘**。分享链接需要是可访问的夸克分享 URL，私密链接要同时给提取码。如果官方 CLI 对某条分享拒绝直连下载，技能会停下来提示；只有用户明确同意后，才用 `--share-save-dir`/`--share-save-fid` 转存到空目录再取材。

### 3.2 时间范围

| 参数 | 说明 |
| --- | --- |
| `--start <YYYY-MM-DD>` | 起始日期（含当天 00:00） |
| `--end <YYYY-MM-DD>` | 结束日期（含当天 23:59:59） |
| `--months <n>` | 未给 `--start` 时向前推 n 个月，默认 12 |

「一整 12 个月」建议显式传 `--start` 和 `--end`，例如 `--start 2025-12-11 --end 2026-12-11`，跨年时最清楚。

### 3.3 过滤规则

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--device-mode` | `quark` | `quark`=只留夸克眼镜（EXIF 优先、分辨率兜底）；`strict`=必须有夸克 EXIF；`any`=不过滤 |
| `--device-res` | 内置白名单 | 无 EXIF 时的分辨率白名单，逗号分隔，如 `4032x3024,4009x2255` |
| `--keep-screenshots` | 关 | 加了这个参数才保留截图 |

默认分辨率白名单：`4032x3024`、`4096x3072`、`4009x2255`、`2586x2193`、`2586x2463`、`2151x2175`、`1474x1105`、`1022x1156`。

设备判定优先级：
1. EXIF/`shoot_device` 含 `quark` 或 `alibaba` → 夸克眼镜；
2. 有明确其他厂商 EXIF（Make/Model/shoot_device）→ 剔除（手机照片走这里）；
3. 无 EXIF → 分辨率命中白名单算夸克眼镜，否则剔除。

去重规则：去掉 `(1)`、`_roll`、`_pitch`、`_c` 等后缀得到 stem，同 stem 保留文件最大的一张；同一秒保留最大的一张。

时间来源优先级：EXIF `DateTimeOriginal` → 文件名日期时间 → 夸克 `l_shot_at` → 上传时间/mtime（标记「估计」）。

### 3.4 选片

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--theme` | `day` | 主题：`day`=一天时间线；其他名称（动感/快节奏/慢节奏/叙事/旅游/美食等）按普通主题处理，放宽每小时覆盖 |
| `--shot-duration` | 1.2 | 单张镜头节奏（秒）；用于反推张数，约 4 声秒表滴答 |
| `--target-shots` | `auto` | 目标镜头数。`auto`：默认主题取「有素材的小时数」与「时长÷节奏」的较大值，主题模式取「时长÷节奏」，并受可用素材数约束 |
| `--coverage-start` | 6 | 全天候起始小时 |
| `--coverage-end` | 24 | 全天候结束小时（不含 24 本身） |
| `--coverage-mode` | 按主题 | `day` 主题默认 `hour`；其他主题默认 `off`（按主题自由选片）。可显式覆盖 |
| `--coverage-policy` | `warn` | `warn`=缺小时只提示；`strict`=缺小时/镜头数不足直接失败 |
| `--pick` | 无 | 用户指定主选编号，如 `1,3,5-8`（编号来自候选清单） |
| `--candidates-limit` | `all` | 候选清单每小时展示数量；`all` 或 `0` 展示全部，也可传如 `20` 限制 |
| `--order` | `clock` | 成片顺序：`clock`=以选中照片中 24 小时内最早的时间点为起点、0 点照片固定收尾；`date`=按完整日期 |
| `--skip-score` | 自动 | 跳过 ffmpeg 画质评分，只用分辨率/文件大小 |

选片算法（`coverage-mode hour`）：

1. 把 06:00-23:59 切成 18 个小时槽，统计每小时候选数与最佳候选。
2. 按「该小时分布在不同拍摄日的天数」从少到多排序（最受限的小时先选），每槽先选一张。
3. 每槽优先选「当天还没被选中」的最高综合分候选；综合分 = 画质分 × 月份稀缺加权（未用过的月份 1.25，用一次 1.10，多次递减至 0.8）。
4. 补足到目标镜头数时，优先选没被用过的拍摄日，仍不足才允许同日（记录在 `relaxedDateExtras`）。
5. 输出 `coverage`（覆盖槽数、缺失小时、放宽记录）与 `diversity`（拍摄日数、月份数、每月张数）。

默认主题的目标镜头数：`max(有素材的小时数, round(目标时长 / 单张节奏))`，再受候选总数与 60 张上限约束。30 秒 × 1.2 秒/张约 25 张；素材不足时自动减少，素材集中在少数小时时不会强行凑满 30 秒。

画质分：一次 ffmpeg 同时算模糊度（`blurdetect`，越低越清晰）和亮度（`signalstats` 的 YAVG），结合分辨率与文件大小：

```
sharp = 1000 / (1 + blur)
score = sharp × 分辨率系数 × 曝光系数 × 文件大小系数
```

备选：每张主选给出至多 2 张备选，优先同小时 60 分钟内的，按评分排序，写在 `selection.json.alternatives` 和故事板里。

### 3.5 渲染

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--duration` | 30 | 成片时长（秒）；配合 `--cuts` 时表示成片总长 |
| `--cuts` | 无 | 按指定切镜时刻卡点：升序秒数、数量=镜头数−1，如 `--cuts 0.57,1.8,3.0`；每个时刻是「新照片完全出现」的时间点，转场从该时刻往前 `--xfade` 秒开始 |
| `--width` `--height` | 1080 1620 | 画幅，默认 2:3 竖屏 |
| `--fit` | `blur` | 2:3 填充方式：`blur`=模糊背景（照片完整）；`crop`=直接裁切铺满 |
| `--motion` | `none` | 运镜：`none`=固定机位（默认，不推不拉不横移）；`push`=统一慢推；`pull`=统一慢拉；`punch`=切点冲击缩放；`theme`=跟随主题自动选择；`auto`=旧版 5 种交替（会左右平移） |
| `--fps` | 30 | 帧率 |
| `--xfade` | 0.25 | 交叉溶解时长（秒） |
| `--order` | `clock` | 成片顺序：`clock`=以最早时间为起点、0 点收尾的一天时间序；`date`=完整日期序 |
| `--timestamp` | `clock` | 时间戳：`clock`=仅整点 `13:00`；`hour`=日期+小时；`minute`；`second`；`off` |
| `--timestamp-pos` | `left` | `left`=左上角；`right`=右上角 |
| `--font` | 自动探测 | 时间戳字体（.ttf/.ttc） |
| `--watermark` | `both` | 水印开关：`both`=左下角 + 右下角 `Quark Glasses`（默认）；`left`=只留左下角；`off`=关闭 |
| `--watermark-left` | `assets/watermark-left.png` | 左下角水印 PNG，可换成自定义图片 |
| `--watermark-right` | `assets/watermark-right.png` | 右下角 `Quark Glasses` 水印 PNG，可换成自定义图片 |
| `--watermark-scale` | `0.075` | 水印缩放比例，相对画面短边（0.075 ≈ 短边的 7.5%） |
| `--watermark-margin` | `24` | 水印距画面边缘的像素边距 |
| `--watermark-opacity` | `0.9` | 水印不透明度（0-1） |
| `--music` | 必填 | BGM 文件；不想加音乐时用 `--no-music` |
| `--bgm-volume` | 0.8 | BGM 音量（0-2） |
| `--sfx` | `off` | 叠加音效：`auto`=内置自制秒表滴答声；或指定音频文件；`off` 关闭 |
| `--sfx-volume` | 0.45 | 音效音量（0-2） |
| `--preset` | `medium` | x264 编码预设 |
| `--crf` | 18 | x264 画质 |
| `--overwrite` | 关 | 覆盖同名成片；默认自动改名为 `(2)`、`(3)` |

镜头时长公式：`clipDuration = (duration + (n-1) × xfade) / n`，再按帧对齐，保证成片总长≈`duration`。

卡点模式（`--cuts`）：给出 n−1 个切镜时刻后，第 i 张照片在对应时刻 `s_i` 完全出现（交叉溶解从 `s_i − xfade` 开始），每张照片的片段长度单独计算（`s_i − s_{i−1} + xfade`），总长由 `--duration` 决定（缺省为最后一个切点再加一个切点间隔）。适合先把 BGM 的鼓点/拍点测出来再剪；音效 `--sfx auto` 也会改为按这些切点出滴答。成片仍可 `--no-music` 输出纯净画面，方便后期对齐外部音乐。

成片顺序：默认按「一天」叙事——起点是选中照片中 24 小时内**最早的时间点**（例如最早一张是 05:40，片子就从 05:40 开始），之后按钟表时间推进，**0 点照片固定排在片尾作为结尾**；不再固定从 06:00 开始。同一时间按拍摄时间先后。需要按完整日期排序时用 `--order date`。

单镜头画面（`--fit blur`）：背景 = 原图放大铺满 + `boxblur` 模糊；前景 = 等比缩放居中。默认 `--motion none` 固定机位，画面不推不拉不横移；`push` 每张同方向缓慢推近到 1.08，`pull` 从 1.08 缓慢回到 1.0，`punch` 在每个切点从 1.10 快速落回 1.0 再保持；`theme` 按主题自动选（见 3.0）；`auto` 为旧版 5 种交替（含左右平移，容易产生"左飘右飘"）。`--fit crop` 时跳过模糊背景，直接把原图放大裁切到 2:3 再应用运镜。时间戳默认画在左上角（非首镜头延迟 0.25s 显示，避免转场时两个时间戳叠加）。双水印默认开启：`--fit blur` 时左下角水印与右下角 `Quark Glasses` 水印精确贴在**原照片**的左下角与右下角（跟随前景照片的实际边界，不贴到模糊背景的画布边缘）；`--fit crop` 时贴在裁切后画面的左下角与右下角，并随镜头切换淡入淡出。

音频：BGM 循环裁到总长，1s 淡入、1.2s 淡出；有音效时与 BGM 混音（`amix normalize=0`）后再统一编码。输出 H.264 + AAC 192k、`yuv420p`、`+faststart`。

### 3.5.1 秒表滴答音效（踩点）

`--sfx auto` 不是简单循环一个音频文件，而是**按成片节奏现场合成**：每张照片的时间戳出现的那一刻正好一声滴答（首张从 0 秒开始），镜头间隔 = `clipDuration - xfade`（22 镜头/30 秒时约 1.35 秒一声）。滴答声由 `scripts/sfx-lib.js` 纯算法合成（衰减正弦 + 噪声 click，tick/tock 交替），不含任何第三方素材，可放心商用。

`assets/stopwatch-tick.wav` 是同样算法的 12 秒独立预览文件，方便单独试听；需要重新生成或改速度：

```bash
node scripts/sfx.js --out "assets/stopwatch-tick.wav" --seconds 12 --interval 0.5
```

`--interval 0.5` 表示每 0.5 秒一次（滴答滴答）；`1` 表示每秒一次。渲染时用 `--sfx auto` 启用踩点音效，或用 `--sfx <你的.wav>` 指定其他音效（文件模式会循环播放，不踩点）。

### 3.5.2 双水印

成片默认带双水印（`--watermark both`）：左下角水印 + 右下角 `Quark Glasses` 水印，默认读取内置 `assets/watermark-left.png` / `assets/watermark-right.png`，不依赖网络和第三方素材。

贴图位置随 `--fit` 变化：

- `--fit blur`（边缘模糊填充，默认）：水印精确贴在**原照片**的左下角与右下角。也就是说水印跟着前景照片的真实边界走，不会跑到上下模糊背景的外沿。
- `--fit crop`（放大裁切铺满）：水印贴在裁切后画面的左下角与右下角，随镜头切换一起淡入淡出，不会在转场瞬间突然出现。

常用调整：

```bash
# 只留左下角水印
node scripts/main.js render --out-dir out --music "<BGM文件>" --watermark left

# 关闭双水印
node scripts/main.js render --out-dir out --music "<BGM文件>" --watermark off

# 换成自定义水印，并调大一点、靠边一点
node scripts/main.js render --out-dir out --music "<BGM文件>" \
  --watermark-left "assets/my-left.png" --watermark-right "assets/my-right.png" \
  --watermark-scale 0.09 --watermark-margin 32 --watermark-opacity 0.85
```

`--watermark-scale` 是相对画面短边的比例（0.075 ≈ 短边的 7.5%），换画幅（如 2K `--width 1440 --height 2160`）时水印大小会等比跟着变，不用重新调；`--watermark-margin` 以像素计；`--watermark-opacity` 取 0-1，默认 0.9 略微透出底图。

### 3.6 输出

| 参数 | 说明 |
| --- | --- |
| `--out-dir <dir>` | 工作产物目录（scan/selection/storyboard 都在这） |
| `--out-local <dir\|file.mp4>` | 成片输出到本地（仅 PC/本地执行有效） |
| `--out-file <file.mp4>` | 直接指定成片完整路径 |
| `--out-quark <path>` | 成片上传到夸克目录，不存在会自动创建 |
| `--out-quark-fid <fid>` | 上传到指定夸克 fid |
| `--out-name <name.mp4>` | 成片文件名，默认 `year-recap.mp4` |
| `--image-name <name.jpg>` | `probe-image` 的输出文件名，默认 `app-image-test.jpg` |

默认输出目录优先级：`--out-file` 的目录 > `--out-dir` > `--out-local` > 环境变量 `YEAR_RECAP_OUT_DIR` / `QWENWORK_SESSION_DIR` / `QWENWORK_WORKSPACE` / `WORKSPACE_DIR` > `~/Videos/year-recap`（Win/macOS）或 `./output`。

### 3.7 其他

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 只扫描+选片，不渲染 |
| `--json` | 结果以 JSON 输出（便于 agent 解析） |
| `--verbose` | 更多日志 |
| `--keep-work` | 保留渲染工作目录（排查用） |
| `--scan-file <path>` | 指定 scan.json 位置 |
| `--selection <path>` | render 时指定 selection.json |
| `--no-upload` | 即使给了 `--out-quark` 也不上传 |

## 4. 产物说明

| 文件 | 内容 |
| --- | --- |
| `scan.json` | 全部候选记录（时间、来源、设备、尺寸、评分字段）与过滤统计 |
| `selection.json` | 主选镜头、备选、覆盖统计、日期分布、范围 |
| `candidates.html` | 按小时分组的候选清单（缩略图版），⭐ 标出当前入选；默认展示每小时全部候选，供用户挑片 |
| `candidates.md` | 候选清单纯文本版，每行「编号 \| 时间 \| 评分 \| 文件」，默认全部列出 |
| `storyboard.html` | 可视化故事板：缩略图、时间、编号、覆盖/分布摘要 |
| `storyboard.md` | 纯文本版故事板，方便粘贴 |
| `selection-order.txt` | 按成片顺序的素材路径清单，可直接贴给用户 |
| `year-recap.mp4` | 成片 |

## 5. 典型场景

### 5.1 PC 端，本地文件夹 → 本地成片（2:3 + 秒表音效）

```bash
node scripts/main.js run --src "<本地照片目录>" \
  --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --sfx auto \
  --out-local "<输出目录>"
```

### 5.2 PC 端，本地素材 → 本地 + 夸克双输出

```bash
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --out-local "<输出目录>" --out-quark "年度回顾"
```

### 5.3 手机端 / 云端，夸克取材 → 夸克成片

```bash
node scripts/main.js run --src-quark "照片/夸克眼镜" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --sfx auto --out-quark "年度回顾"
```

手机端没有本地文件夹概念；BGM 需要先上传到夸克目录并下载到工作区，或由用户提供沙箱内可访问的文件。

### 5.4 用户亲自挑片（推荐的标准流程）

```bash
# 第 1 步：出候选清单，不渲染
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --out-local out --dry-run
# 把 out/candidates.html 或 candidates.md 给用户看，让用户确认或报编号

# 第 2 步：用户报编号后重选
node scripts/main.js select --scan out/scan.json --pick 6,23,88-90 --out-dir out

# 第 3 步：按新选片渲染
node scripts/main.js render --out-dir out --music "<BGM文件>" --sfx auto
```

### 5.5 2:3 直接裁切（不显示模糊背景）

```bash
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --sfx auto --fit crop --out-local "<输出目录>"
```

### 5.6 按完整日期排序（不用一天时间序）

```bash
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --order date --out-local "<输出目录>"
```

### 5.7 指定主题，按时长反推张数

```bash
# 30 秒 ÷ 0.6 秒/张 ≈ 50 张；主题模式放宽每小时覆盖
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --theme 动感 --duration 30 --shot-duration 0.6 --motion punch \
  --music "<BGM文件>" --sfx auto --out-local "<输出目录>"
```

### 5.8 夸克相册人工选图 → 分享链接 → 导入剪辑

适合美食 / 旅行 / 风景这类主题：夸克智能相册识别不一定准，由用户在 App 里人工选好，再让技能导入。

```bash
# 1) 先在夸克 App 相册多选照片，生成分享链接（可设提取码）
# 2) 直接把链接交给技能：下载到本地临时目录 → 选片 → 出候选清单
node scripts/main.js run --src-share "<分享链接>" --share-passcode "<提取码>" \
  --theme food --device-mode any \
  --start 2025-12-11 --end 2026-12-11 --music "<BGM文件>" --out-local "<输出目录>" --dry-run

# 3) 用户确认选片后，去掉 --dry-run 渲染
```

注意：
- 默认**直接下载**分享里的文件到本机临时目录，不转存网盘、不占网盘空间。
- 手机照片默认会被设备规则剔除，必须加 `--device-mode any`。
- 如果官方 CLI 拒绝直连下载（常见于他人分享），技能会停下来提示；只有你同意后，才加 `--share-save-dir <空目录>` 先转存再取材。
- 目录名不要写开头的 `/`，否则 Git Bash 会路径转换。
- 分享里子目录多时下载会逐个进行；照片数量多时耐心等待。

### 5.9 调整或关闭双水印

```bash
# 默认就是双水印，无需额外参数；想关掉或只留一侧：
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --watermark off --out-local "<输出目录>"

# 换自定义水印并微调大小、边距、透明度
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" \
  --watermark-left "assets/my-left.png" --watermark-right "assets/my-right.png" \
  --watermark-scale 0.09 --watermark-margin 32 --watermark-opacity 0.85 \
  --out-local "<输出目录>"
```

## 6. 夸克相关命令

```bash
node scripts/main.js quark-browse --path "照片"          # 看目录结构
node scripts/main.js quark-browse --fid <fid> --json      # 指定 fid 并用 JSON 输出
node scripts/main.js quark-upload --file out/year-recap.mp4 --out-quark "年度回顾"
node scripts/main.js quark-login --token <token>          # 不建议在公开聊天里传 token
```

优先让用户在官方「夸克网盘」技能里完成授权，再运行本 Skill；本 Skill 共用该登录态。

## 7. 退出码与 JSON

- 正常结束退出码 0；参数错误/环境缺失/渲染失败为非 0，stderr 带 `[year-recap]` 前缀日志。
- `--json` 时 stdout 只输出一段 JSON；进度与日志走 stderr。
