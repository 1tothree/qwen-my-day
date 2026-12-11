# Queen My Day · 年度高光回顾

把过去一年（连续 12 个月）用夸克眼镜拍下的高光照片，剪成一条 30 秒 2:3 竖屏短片。

Queen My Day（我的一天）是默认主题：按一天的时间线叙事，06:00–24:00 每个有素材的小时至少入片 1 张，最早的时间点开头、0 点素材收尾，左上角只显示该照片的整点时间戳。

## 能力

- **素材来源**：本地文件夹、夸克网盘目录，或夸克分享链接（直接下载到本地临时目录，不转存网盘）；默认只扫「我的备份 > 来自：Quark Glasses <型号> 备份」。
- **自动筛片**：按 EXIF / 分辨率白名单识别夸克眼镜照片，剔除手机照片、截图、重复图与无时间素材。
- **选片**：小时覆盖优先（最稀缺的小时优先），再按时段做画质评分；补位时优先未被用过的拍摄日，保证全年分散。
- **先对齐再剪**：开始前先问清主题、时长、节奏、运镜、2:3 填充方式（全画面 + 模糊背景 / 放大裁切铺满）、BGM 和输出位置。
- **先看后剪**：先产出 `candidates.html` / `candidates.md` 候选清单和 `storyboard.html` / `storyboard.md` 故事板，用户确认或改编号后才渲染。
- **成片**：默认 30 秒、1080×1620（2:3）、30fps，交叉溶解、固定机位、左上角整点时间戳；2:3 默认模糊背景填充，也可放大裁切铺满；可选 `push` / `pull` / `punch` / 跟随主题 `theme`。
- **输出**：本地文件夹和/或夸克目录；2K 可用 `--width 1440 --height 2160 --fit crop`。
- **声音**：BGM 必须由用户提供；可选内置合成的秒表滴答音效（`--sfx auto`），对齐每张照片时间戳出现的时刻。

## 运行环境

只支持**千问办公（QwenWork）桌面端**。网页端、钉钉入口、千问办公手机 App、千问 App 不在支持范围；手机端只用于观看成片。

- Node.js >= 18
- ffmpeg / ffprobe（建议 6.0+，9.x 已测试），不在 PATH 时可用 `FFMPEG_PATH` / `FFPROBE_PATH` 指定
- 用夸克网盘取材时，需要官方「夸克网盘」技能的登录态

自检：

```bash
node scripts/main.js probe
```

## 安装

技能目录为 `~/.qwenworkcn/skills/`（Windows：`C:\Users\<用户名>\.qwenworkcn\skills\`）。三种方式任选：

1. 把整个 `queen-my-day` 文件夹放进该目录；
2. 千问办公左侧「扩展」→「技能」→「安装技能」，上传 `SKILL.md` 及 `scripts/`、`references/`、`assets/` 下的辅助文件；
3. 在对话里把本仓库地址发给千问办公，让它下载并放到技能目录。

## 快速开始

完整的中文使用说明见 [MANUAL.md](MANUAL.md)。

```bash
# 只扫描，统计一年内合格素材
node scripts/main.js scan --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 --out-dir out

# 生成候选清单，给用户挑片（不渲染）
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --out-local "<输出目录>" --dry-run

# 用户确认后去掉 --dry-run 渲染
node scripts/main.js run --src "<本地照片目录>" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --out-local "<输出目录>"

# 从夸克眼镜备份取材，成片回传夸克
node scripts/main.js run --src-quark "照片/夸克眼镜" --start 2025-12-11 --end 2026-12-11 \
  --music "<BGM文件>" --sfx auto --theme day --motion none --out-quark "年度回顾"
```

常用参数见 [SKILL.md](SKILL.md)，完整说明见 [references/usage.md](references/usage.md)，报错处理见 [references/troubleshooting.md](references/troubleshooting.md)。

## 目录结构

```
queen-my-day/
├── SKILL.md
├── scripts/          # scan / select / render / quark / exif / sfx 等
├── references/       # usage.md、troubleshooting.md
└── assets/           # 秒表滴答试听音效
```

## 约束

- 夸克网盘源文件只读，不重命名、不移动、不删除。
- 只向用户显式指定的输出目录上传。
- BGM 由用户提供以规避版权；音效只用内置合成，不下载第三方素材。
- 不读取官方 `quark-drive.cjs` 源码，只调用其 CLI。
- 照片不会上传到云端视觉模型；渲染全程在本地 ffmpeg 完成。
