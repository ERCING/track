# 基于路径数据做 F13 风格动画 —— 可行性调研

> 调研时间：2026-12-19　范围：仅调研，未改任何功能代码。
> 「F13」指 YouTube 气旋频道 **Force Thirteen**（force-13.com / @Forcethirteen）的路径动画与年度季动画。

## 1. 结论速览

| 问题 | 结论 |
| --- | --- |
| 能不能做？ | **能，且大部分地基已经在本工程里**：报点数据模型、等距圆柱投影、离线底图、Canvas 2D 渲染器、任意分辨率离屏出图。缺的是「时间轴 + 逐帧状态 + 视频编码 + 风格化视觉层」。 |
| 属于什么性质的工作？ | 以新增模块为主（`src/lib/animation.js` + 一个动画面板），**不需要重写渲染器**；现有 `renderScene` 是纯函数，天然可以逐帧调用。 |
| 单条路径动画 MVP | 1～2 个迭代（时间轴、插值、播放/拖动预览、1080p 导出、进度条）。 |
| 整季多风暴动画 | 再加 1～2 个迭代（同屏多风暴、信息面板、片头/片尾/统计）。 |
| F13 那种「视觉质感」 | 再加 1～2 个迭代（旋转气旋图标、深色主题、字体、缓动、排版）。这是美术活，不是技术风险。 |
| 卫星云图叠加 | 可选、独立工程：数据量大、要重投影、要处理授权；F13 的「路径动画」本身并不依赖云图。建议 MVP 不做。 |
| 最大技术风险 | 编码管线（Electron 里怎么把帧变成 MP4）与长视频内存；两者都有成熟解法（见 §4）。 |

## 2. F13 风格拆解（做之前要对齐的「风格」到底指什么）

F13 的动画分两类，视觉元素大致如下（其风格随年代改版，2021 年起官方称为 “revamped animation styles and storm tracks”，所以最好指定一条参考视频作为「版本锚点」）：

- **单风暴路径动画**（如 *Track of Typhoon Hagibis (2019)*）
  - 底图：深色或低饱和的世界地图，海岸线/国界细线；
  - 路径：随强度分色的折线，逐段「长出来」；
  - 当前位置：一个**会旋转的气旋图标**（螺旋/风眼），颜色随强度变化（TD 蓝、TS 青、C1 黄、C2 橙、C3 橙红、C4 红、C5 紫粉一类）；
  - 信息：风暴名、等级、气压、风速、时间（UTC）常驻面板；
  - 节奏：匀速推进 + 开头标题卡 + 结尾总结；配乐。
- **整季动画**（如 *2021 Atlantic Hurricane Season Animation*）
  - 同一张图上多条路径先后出现，多个风暴可同时存在；
  - 日期/时间轴滚动；片尾统计（命名风暴数、ACE 等）；
  - 片头/片尾卡、字幕条、频道 Logo。
- **F13 的资产边界**：Logo、频道名、片尾曲（如 “In Summary”）是他们的品牌资产/受版权保护，不能直接搬进我们的导出视频。我们做的是「F13 风格（inspired by）」，要自绘图标、自拟标题、用可商用/CC 音乐。

## 3. 现有工程可直接复用什么

| 能力 | 位置 | 对动画的价值 |
| --- | --- | --- |
| 报点模型：lat / lon / time(UTC ISO) / type / intensity / pressure / wind / note，支持多风暴 | `src/lib/storm.js`、`src/lib/project.js` | 时间轴与逐帧采样的数据基础 |
| ATCF b-deck 导入/导出、合并去重 | `src/lib/bdeck.js` | 现成的路径数据入口（IBTrACS 等需要另加导入或先转 b-deck） |
| 等距圆柱投影 + 经度环绕 | `src/lib/projection.js` | 任意画幅/分辨率都能算坐标；动画导出只是换 `width/height/scale` |
| 离线底图：NASA Blue Marble 三级位图 + Natural Earth 50m 矢量 | `src/lib/basemap.js`、`public/geo/` | 不用联网、不受瓦片服务条款限制 |
| 纯函数 Canvas 渲染：`renderScene(ctx, {vp, basemap, storms, ui, baseCanvas, mode, backgroundImage})` | `src/lib/draw.js` | **动画帧 = 每帧构造一份「截断到时刻 t 的 storms」再调它**；`baseCanvas` 可缓存静态底图，避免每帧重画矢量 |
| 强度分色、形状编码、非 6 小时报点缩小、标题/图例/ACE 框 | `src/lib/draw.js`、`src/lib/storm.js` | 与 F13 的配色体系基本同源（Wikipedia Template:Storm colour） |
| 任意分辨率离屏导出 PNG（`factor` 放大、`uiScale` 保持屏幕尺度） | `src/App.jsx` 的 `exportPng` | 证明「高分辨率离屏渲染」这条路已通，动画可直接沿用同一套参数 |
| ACE 计算 | `src/lib/ace.js` | 片尾统计现成 |
| Electron 壳（`app://` 协议、另存为对话框、单实例） | `electron/main.cjs` | 导出大文件可走下载对话框；要流式写盘/调外部程序需加 IPC（目前无 preload） |

**一句话**：现在能把「某一时刻的完整路径图」画到任意尺寸的画布上；做动画只是把它变成「对 t 从 0 到 T 采样，得到 T×fps 张不同的图，再编码成视频」。

## 4. 差距清单与实现路线

### 4.1 需要新增的模块

1. **`src/lib/animation.js`（纯函数，可写 node:test）**
   - `buildTimeline(storms)`：全局起止时间、每风暴起止时间；
   - `sampleStormAt(storm, t)`：返回 `{ points: 截断到 t 的报点, current: 插值出的当前位置/强度/气压/风速 }`；
     - 位置线性插值（6 小时间隔下大圆插值与线性差异可忽略）；
     - 强度按等级阶梯（取前一点或后一点，取决于 F13 风格；可用 `windForIntensity` 兜底）；
     - 气压/风速线性插值或阶梯，均可选；
     - 时间对齐：IBTrACS 有 3 小时点，b-deck 多为 6 小时点，时间轴按真实时间推进即可。
   - `sampleFrame(storms, t)`：输出给 `renderScene` 的 storms 与 HUD 数据（日期、活跃风暴列表、ACE 累计）；
   - 缓动/保持：风暴淡入淡出、路径「生长」到当前位置。
2. **`src/components/AnimationPanel.jsx` + 预览**
   - 时间轴滑杆、播放/暂停、速度、循环、分辨率/帧率/码率、导出按钮与进度；
   - 预览可直接复用 `MapCanvas` 的绘制路径（requestAnimationFrame 驱动，每次 setState 当前 t）；
   - 导出时用离屏 canvas（或 OffscreenCanvas），`ui` 里关掉 `selectedId/pending/hoverId` 等编辑态（`exportPng` 已经这么做了）。
3. **编码/封装模块**
   - 见 4.2 选型；输出文件走现有 `<a download>` → Electron 的另存为对话框。
4. **风格层（可选迭代）**
   - 自绘旋转气旋图标（Canvas 路径或 SVG→Image，按强度取色/换形）；
   - 深色底图主题（现有 `MAP_STYLE` 灰陆白海、`SATELLITE_STYLE` 深蓝海，可再加一套「F13 风」）；
   - 标题卡/片尾卡/时间条排版；OFL 字体（Noto Sans SC、Inter、Barlow Condensed 等）需在导出前 `document.fonts.load`。

### 4.2 视频编码：三条路

| 方案 | 做法 | 优点 | 缺点 |
| --- | --- | --- | --- |
| A. `canvas.captureStream` + `MediaRecorder` | 浏览器原生录制 | 零依赖、最快能跑通 | **只能实时录**（3 分钟视频录 3 分钟）；多为 WebM/VP8/VP9；长视频占用内存；控制精度低 |
| B. **WebCodecs `VideoEncoder` + `mp4-muxer`/`webm-muxer`（推荐 MVP）** | 逐帧 `render → new VideoFrame(canvas, {timestamp}) → encoder.encode() → muxer` | 纯前端、离线、快于实时、帧精确、可 H.264/VP9/AV1（H.264 取决于 Electron 自带编解码器，失败回退 VP9/AV1 或 WebM） | 需加 1 个 MIT 小依赖（muxer）；要处理编码器队列与背压；带音轨需再接 `AudioEncoder`（MVP 可先无声） |
| C. PNG 序列 + ffmpeg | 主进程 `spawn` ffmpeg，把 PNG 或原始 RGBA 通过 stdin 喂进去 | 质量/兼容性最好，能带音轨、CRF/码率随便调 | 本机**没装 ffmpeg**；要随应用打包二进制（`ffmpeg-static` 每平台约几十 MB，安装包变大）；要给 Electron 加 preload/IPC 才能落盘和起进程 |

> 环境事实：本机 `ffmpeg` 不在 PATH；Electron 实装 44.3.0（内置 Chromium 支持 WebCodecs，Chrome 94+ 起可用）；`electron/main.cjs` 目前 `contextIsolation: true`、无 preload、无 IPC。
> 建议：**MVP 走 B**（符合工程「纯前端、离线」的定位）；若之后要配乐、高码率、稳妥的 MP4，再补 C 作为「专业导出」。

### 4.3 关键风险与对策

- **每帧重画底图太慢**：把静态底图（矢量或位图）先画到一张与输出同尺寸的离屏 canvas，之后每帧只 `drawImage(base) + 画动态层`；`renderScene` 已有 `baseCanvas` 参数可复用。1080p 下动态层只有折线/图标/文字，30 fps 压力很小。
- **长视频内存**：不要攒整段 Blob 再下载（几百 MB 起）；用流式 muxer（`mp4-muxer` 支持 `StreamTarget`/`FileSystemWritableFileStream`），或分段导出。
- **编码器可用性**：启动时 `VideoEncoder.isConfigSupported()` 探测 H.264 → VP9 → AV1 逐级回退；Electron 各平台自带编解码器有差异。
- **数据稀疏**：6 小时一个点，快速增强的风暴会「跳变」；用位置线性插值 + 强度阶梯/缓动掩盖，必要时给强度变化加 0.5～1 s 的过渡动画。
- **字体在导出时没加载**：`await document.fonts.load('700 32px "Inter"')` 再开渲。
- **跨 180° 经线**：现有投影/底图已处理经度环绕；多风暴动画若自动取景，需要 `fitBounds` 跨日界线时的取景策略（现有 `fitBasinView` 可参考）。
- **多风暴同时活跃**：标签避让、图例排序；可先按 ACE 或编号排序，简化处理。

## 5. 素材在哪里取（含许可与备注）

> 标注「已验证」的链接为本次调研实际请求可达（2026-12-19）。

### 5.1 路径 / 最佳路径数据（动画的骨架）

| 来源 | 链接 | 许可/备注 |
| --- | --- | --- |
| **IBTrACS v04r01**（NOAA NCEI，全球，1842–今，多机构列） | 产品页 https://www.ncei.noaa.gov/products/international-best-track-archive ；CSV 目录 https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ （已验证 200，如 `ibtracs.since1980.list.v04r01.csv`） | 美国政府作品，公有领域；建议按文献引用（Knapp et al. 2010, BAMS）。**首选**：一份数据覆盖全球，含 `USA_WIND/PRES`、`TOKYO_*`、`CMA_*` 等列，2004 年后多为 3 小时。需要给本工程加一个 CSV→报点 的导入器（或先转 b-deck） |
| JTWC b-deck（BEST track） | https://www.metoc.navy.mil/jtwc/jtwc.html?best-tracks | 美国政府，公有领域；**本工程已支持导入**，零改动 |
| JMA RSMC 最佳路径（西北太平洋） | https://www.jma.go.jp/jma/jma-eng/jma-center/rsmc-hp-pub-eg/besttrack.html （已验证 200） | 免费公开，注明出处；文本格式，需转换 |
| CMA 最佳路径（中国气象局） | https://tcdata.typhoon.org.cn/ （HEAD 返回 468，可能需浏览器访问；英文页 https://tcdata.typhoon.org.cn/en/zjljsjj.html ） | 免费供研究使用，按要求引用；格式较特殊 |
| NHC HURDAT2（大西洋/东太平洋） | https://www.nhc.noaa.gov/data/ （已验证 200，页面内 #hurdat） | 美国政府，公有领域 |
| BoM（澳大利亚区域） | http://www.bom.gov.au/cyclone/history/ | 政府网站，注明出处 |
| HKO（香港天文台） | https://www.hko.gov.hk/en/wxinfo/currwx/tc_besttrack.htm | 注明出处 |
| Météo-France RSMC（西南印度洋） | https://meteofrance.re/fr/cyclone | 注明出处，数据获取较分散 |
| Digital Typhoon（日本 NII，西北太平洋） | http://agora.ex.nii.ac.jp/digital-typhoon/ | 学术公开；同时有历史卫星图像存档（见 5.3） |
| Wikipedia / Wikimedia 路径图 | — | 图片多为 CC BY-SA，**不要**把别人的路径图当素材；我们自己有数据自己画 |

### 5.2 底图（已有两套，可再加）

| 来源 | 链接 | 许可/备注 |
| --- | --- | --- |
| Natural Earth（矢量 + 阴影浮雕/高程栅格） | https://www.naturalearthdata.com/downloads/ （已验证 200） | 公有领域；**已用 50m 陆地/国界**，可加 10m 精度、湖泊/河流/城市点、`Cross Blended Hypsometric Tints` 等做更精致的底图 |
| NASA Blue Marble（2002，等距圆柱 21600×10800 等） | https://visibleearth.nasa.gov/collection/1484/blue-marble | 公有领域；**已在 `public/geo/blue-marble-*.jpg`** |
| NASA Blue Marble Next Generation（按月，表现季节变化） | https://earthobservatory.nasa.gov/features/BlueMarble | 公有领域；可做「同一年不同季节」的底图切换 |
| NASA GIBS（MODIS/VIIRS 真彩色、云、夜间灯光等 WMTS 瓦片） | https://gibs.earthdata.nasa.gov/ ；文档 https://nasa-gibs.github.io/gibs-api-docs/ | NASA 开放数据，需署名；适合要「带云的真彩色底图」时用，但需缓存瓦片（离线） |
| GEBCO 海底地形 / NOAA ETOPO 2022 | https://www.gebco.net/data-products ；https://www.ncei.noaa.gov/products/etopo-global-relief-model | 免费（GEBCO 需署名）；做海底地形浮雕底图 |
| OpenStreetMap 瓦片 | https://www.openstreetmap.org | ODbL + 瓦片使用政策，禁止离线打包批量抓取；**不建议** |
| GADM 行政区划 | https://gadm.org/license.html | 非商业免费，条款需自查；用 Natural Earth 即可 |

### 5.3 卫星云图（可选，进阶）

| 来源 | 链接 | 许可/备注 |
| --- | --- | --- |
| JMA Himawari-8/9 官方 | https://www.data.jma.go.jp/mscweb/en/himawari89/ | 注明「日本气象厅」；真实全圆盘图，需自己重投影/裁剪 |
| NICT Himawari Real-Time | https://himawari8.nict.go.jp/ | 实时/近实时，适合做直播感；历史存档有限 |
| RAMMB/CIRA SLIDER | https://slider.cira.colostate.edu/ | 有历史个例的云图动画（可参考其配色/区域）；引用 CIRA/RAMMB |
| AWS Open Data：noaa-himawari8 / noaa-himawari9 | https://registry.opendata.aws/noaa-himawari/ （已验证 200） | 开放数据，S3 取数，无需自建接收站；注意流量/费用与访问方式 |
| AWS Open Data：noaa-goes16/17/18 | https://registry.opendata.aws/noaa-goes/ | GOES 全盘/扇形扫描；同样 S3 取数 |
| NCEI 卫星存档（GOES 等） | https://www.ncei.noaa.gov/products/goes | NOAA 公有领域；Himawari 存档页本次 HEAD 为 404，改走 AWS/JMA |
| Digital Typhoon 历史卫星图像 | http://agora.ex.nii.ac.jp/digital-typhoon/ | 1970s–2010s 西北太平洋 GMS/Himawari 系列，适合做「历史台风云图」 |

> 现实建议：云图是**独立产品线**（数据下载→重投影→对齐→缓存→授权），不是「路径动画」的必需品。F13 的路径动画本身主要是底图+路径+图标+HUD。若要做「云图+路径」合成，建议先做一个单风暴个例（如 Hagibis 2019）验证数据量与效果。

### 5.4 图标 / 配色 / 字体 / 音乐

| 类别 | 来源 | 备注 |
| --- | --- | --- |
| 气旋图标 | **自己用 Canvas/SVG 画**（最稳）；或 Wikimedia Commons 的 tropical cyclone symbol、NOAA/NWS 天气符号（美国政府作品公有领域） | 逐个核对文件许可；**不要用 F13 的 Logo/图标原图**。F13 图标的结构拆解、社区重制清单与配色见专题 [F13 风暴图标动画素材](f13-storm-icons.md) |
| 强度配色 | 本工程 `src/lib/storm.js` 已用 Wikipedia `Template:Storm colour`（TD #6EC1EA … C5 #A188FC） | 与 F13 色系接近，可直接沿用；F13 各年代具体色值略有差异 |
| 字体 | Google Fonts（OFL 1.1）：Noto Sans SC（中文）、Inter、Barlow Condensed、Oswald、Roboto | https://fonts.google.com ；可随应用打包 woff2；导出前确保已加载 |
| 音乐/音效 | Kevin MacLeod（incompetech.com，CC BY 4.0）、Pixabay Music、Free Music Archive、YouTube Audio Library | **F13 的配乐（如 “In Summary”）受版权保护，不可用**；CC-BY 需在简介署名 |
| 编码工具 | `mp4-muxer` / `webm-muxer`（npm，MIT）；ffmpeg（https://ffmpeg.org/download.html ，LGPL/GPL；`ffmpeg-static` npm 可随包分发） | MVP 用前者即可；ffmpeg 作为进阶方案 |

## 6. 许可与合规红线（简表）

- ✅ 可用：美国联邦政府作品（NOAA/NCEI/NHC、NASA、JTWC、NWS）— 公有领域；Natural Earth — 公有领域；OFL 字体 — 可打包；CC0/CC-BY 音乐 — 署名即可。
- ⚠️ 需署名/有条件：JMA、CMA、BoM、HKO、Météo-France（注明出处）；GEBCO（署名）；RAMMB/CIRA（引用）；NASA GIBS（署名）；GADM（非商业）。
- ❌ 不可用：F13 的 Logo、频道名做背书、原视频片段、配乐；Wikipedia/Wikimedia 的图片需逐一看许可（多 CC BY-SA，要署名+相同方式共享，且不等于能当自有素材）；OSM 瓦片禁止离线批量抓取。

## 7. 建议的分阶段计划

- **Phase 1 · 单风暴路径动画 MVP**（1～2 迭代）
  - `src/lib/animation.js`：时间轴、逐帧采样、插值；node:test 覆盖（用现有两个样例 b-deck）。
  - 预览：播放/暂停/拖动/倍速；导出：1920×1080、30 fps、H.264 或 VP9 → MP4/WebM；进度条与取消；无声。
  - 复用 `renderScene` + `exportPng` 的参数约定；静态底图缓存到离屏 canvas。
- **Phase 2 · 整季动画**（+1～2 迭代）
  - 多风暴同屏、片头标题卡、片尾统计（ACE 等，`ace.js` 现成）、时间条、信息面板排版。
- **Phase 3 · 风格化**（+1～2 迭代）
  - 自绘旋转气旋图标、深色主题、字体体系、缓动/淡入淡出、片头片尾动画。
- **Phase 4 · 可选**
  - 卫星云图叠加（单风暴个例起步）；音轨/配乐；ffmpeg 专业导出。

**需要你拍板的几个问题**

1. 「F13 风格」以哪条视频/哪一年代为准？（老版简洁图标风 vs 2021 改版后的风）
2. 先做**单风暴路径动画**，还是直接上**整季多风暴**？
3. 导出格式：MP4（H.264）优先还是 WebM 也行？要不要配乐？
4. 是否要卫星云图叠加？（会显著增加数据与工作量）
5. 分辨率/时长目标：1080p30 够不够，要不要 4K/60？
