# 气旋工作室 Cyclone Studio

维基百科台风路径图风格的**离线**报点绘制工具：在等距圆柱投影的地图上点选报点，画出带强度配色的热带气旋路径，并导出 PNG / CSV / ATCF b-deck。纯前端实现，不依赖任何在线地图服务；同时可打包成 Windows 桌面应用。

## 特性

- **离线地图**：NASA Blue Marble 卫星底图（三级金字塔，最高 60 像素/度）与 Natural Earth 50m 矢量底图（灰陆白海）两套风格，全部本地资源
- **维基风格报点**：等边三角形 / 方块 / 圆点区分系统性质，配色沿用 Wikipedia `Template:Storm colour`；非 00/06/12/18Z 的报点自动画成 70% 大小
- **多路径**：一张图上可绘制多条路径，支持撤销 / 重做（120 步）
- **ATCF b-deck**：导入 / 导出 BEST track 文件（只读取 `BEST` 技术列的行；导入时合并同一时次的重复行，数值不一致会在提示里报告并保留先出现的一行；导出时风圈一律写 0），并可在软件内直接编辑 b-deck 文本
- **批量编辑表格**：像表格一样改整条路径的时间 / 坐标 / 性质 / 强度 / 气压 / 风速 / 备注；改风速联动强度，改强度填入代表风速，气压与风速可留空表示未知
- **分洋区导出**：按 WMO 洋区边界把跨洋区路径截断，逐洋区导出 PNG 并自动取景
- **路径动画**：按报点时间回放路径逐段长出的过程（速度 / 进度可调），并可实时录制导出 WebM 视频
- **软件内存档**：多份命名存档，随时保存 / 读取 / 覆盖 / 删除
- **桌面应用**：Electron 打包，绿色免安装版 / 单文件便携版 / NSIS 安装包

## 快速开始

需要 Node.js 18+。

```bash
npm install
npm run dev        # 开发服务器，默认 http://localhost:5173
npm run build      # 构建到 dist/
npm run preview    # 预览构建结果
```

## 打包桌面应用

```bash
npm run app        # 构建并以桌面应用方式直接运行（调试用）
npm run app:dir    # 绿色文件夹  release/win-unpacked/
npm run app:build  # 单文件便携版 release/*-portable.exe
npm run app:setup  # 安装程序   release/*-setup.exe
```

首次打包会下载 Electron 与 NSIS 工具链。若解压后重命名目录被安全软件或沙箱拦截（报 `EPERM ... rename`），可先用 `npm run app:dir` 产出绿色文件夹；应用数据保存在 `%APPDATA%\CycloneStudio`（浏览器版为 localStorage），删除程序目录不会丢失存档。

## 交互

| 操作 | 说明 |
| --- | --- |
| 点击地图空白处 | 给当前路径新增报点（弹出表单确认） |
| 单击报点 | 选中并弹出详情卡片，卡片内可直接改气压 / 风速 |
| 拖拽报点 | 微调位置 |
| 双击报点 | 打开完整编辑对话框 |
| 滚轮 / 拖拽 | 缩放 / 平移 |
| `Ctrl+Z` / `Ctrl+Shift+Z` | 撤销 / 重做 |
| `Delete` | 删除选中的报点 |
| `Enter` | 编辑选中的报点 |
| 顶栏「路径动画」 | 按报点时间回放路径：空格播放 / 暂停，拖进度条逐帧查看，可导出 WebM |
| 顶栏「气旋季动画」 | F13 成片风格：整季时间轴、气旋图标沿路径移动、日期环、ACE 进度条与片尾峰值横条，可导出 720p/1080p WebM |

## 数据格式

**报点字段**：时间（UTC，无时区 ISO 片段 `YYYY-MM-DDTHH:00`）、纬度、经度、系统性质（TC / ST / EX / DB / LO）、强度等级（TD / TS / C1–C5 / UN，风速≥35kt 时按萨菲尔-辛普森分级自动推断）、中心气压、最大风速、备注。

**导入 / 导出**：

- `.txt / .bst` —— ATCF b-deck（BEST track），按「洋区 + 编号 + 年份 + 时次」去重
- `.json` —— 工程文件（路径集合 + 视野，带版本号，可跨设备继续编辑）
- `.csv` —— 报点坐标表（UTF-8 BOM，Excel 直接打开）
- `.png` —— 按视野或按洋区导出的路径图
- `.webm` —— 顶栏「路径动画」录制的视频（VP9 / VP8）

导入（b-deck 与 json 工程）一律**追加**到现有路径之后，不会覆盖当前内容；误操作可用「撤销」整段回退。

**本地存储**：自动草稿与软件内存档保存在 localStorage 的 `cyclone-studio/v1`（浏览器按站点、桌面版按 `%APPDATA%\CycloneStudio` 的 Chromium 配置分库存放，换 origin 或换配置目录都读不到旧数据）。

旧版「台风路径报点工具」留下的数据在存储键 `typhoon-track-plotter/v1` 下（与本应用同 origin 时仍可读到）：启动时如果没有可恢复的新草稿，地图下方会提示「检测到旧版工程」，点「载入旧工程」即可接管路径并自动迁移软件内存档，旧键原样保留；点「忽略」则本次不再提示，之后可用「打开工程」从 `recovered/recovered-project.json` 之类的导出文件找回。

## 洋区边界

按 WMO 各区域专业气象中心（RSMC/TCWC）的责任海区划分：

| 洋区 | 纬度 | 经度 |
| --- | --- | --- |
| 西北太平洋 | 赤道以北 | 100°E – 180° |
| 中东太平洋 | 赤道以北 | 180° – 中美地峡 |
| 北大西洋 | 赤道以北 | 中美地峡 – 0° |
| 北印度洋 | 赤道以北 | 45°E – 100°E |
| 南印度洋 | 赤道以南 | 20°E – 90°E |
| 澳洲区 | 赤道以南 | 90°E – 160°E |
| 西南太平洋 | 赤道以南 | 160°E – 180° |
| 东南太平洋 | 赤道以南 | 180° – 70°W |
| 南大西洋 | 赤道以南 | 70°W – 20°E |

- 大西洋与东太平洋之间是中美地峡而不是某条经线，用近似折线分隔（8°N 处 77°W、22°N 处 100°W），墨西哥湾因此仍属北大西洋
- 西南 / 东南太平洋以 180° 日界线分界；日界线上的点归西北太平洋
- 边界定义集中在 `src/lib/basins.js`，改一行即可调整

## 目录结构

```
src/
  components/  画布、报点卡片、对话框、列表等界面组件
  hooks/       useHistory —— 撤销 / 重做
  lib/
    projection.js  等距圆柱投影与视野约束
    draw.js        Canvas 绘制层（底图、连线、报点、图例、标题）
    basemap.js     离线底图加载与金字塔选层
    basins.js      洋区边界、跨洋区截断
    bdeck.js       ATCF b-deck 解析与序列化
    storm.js       系统性质、强度等级与配色
    storm-icons.js F13 风格风暴图标生成器（自绘 SVG，三层可叠加）
    animation.js   路径动画时间轴与逐帧采样（纯函数）
    f13-animation.js 气旋季动画：整季时间轴、自动取景、强度/ACE 采样（纯函数）
    f13-scene.js   气旋季动画的 Canvas 绘制层（深色地图、日期环、ACE 条、片尾横条）
    time.js        UTC 时间字段处理
    project.js     工程文件读写、软件内存档、CSV
electron/      Electron 主进程（app:// 协议、另存为对话框、单实例）
public/geo/    离线底图数据（卫星图金字塔 + 海岸线 / 国界）
public/storm-icons/  F13 风格图标素材（主体 / 弧线 / 等级字三层 + 合一图标）
scripts/build-storm-icons.mjs  重新生成图标素材与预览页
docs/          调研文档与图标预览（storm-icons-preview.html / .png）
```

## F13 风格风暴图标素材

`src/lib/storm-icons.js` 参数化生成 13 个等级（TD/TS/C1–C5/SD/SS/EX/L/R/UN）的原创矢量图标，
配色采用社区重制版实测的荧光色表，图形全部由代码绘制（无第三方素材）。每个等级拆成三层，
便于旋转动画叠加：主体（3°/帧）、外圈弧线（4°/帧，仅 C2+，C4/C5 加 extra arcs）、等级字（静止）。

```bash
node scripts/build-storm-icons.mjs   # 重新生成 public/storm-icons/*.svg 与 docs/storm-icons-preview.html
```

预览见 `docs/storm-icons-preview.png`。图标目前是独立素材，尚未接入地图报点绘制（地图仍用 `storm.js` 的 Wikipedia 配色）。

## 路径动画

顶栏「路径动画」按钮会打开回放面板，范围就是「导出设置」里勾选的路径（指定洋区时的裁剪同样生效）：

- **时间轴**：取所有报点时间的最小 / 最大值；t 时刻只画已经发生的报点，并在末尾补一个按时间线性插值的头点（经纬度、风速、气压；跨 180° 走短弧；强度 / 系统性质沿用前一个报点）
- **回放**：空格键或「播放」开始，速度可选 3 / 6 / 12 / 24 小时/秒；拖进度条会暂停并定位到该时刻
- **导出 WebM**：帧率 24 / 30 / 60 fps，宽度 1280 / 1920 px（高度按当前地图视野比例自动取偶）；用 `canvas.captureStream` + `MediaRecorder` 实时录制，耗时约等于动画时长，录制中可取消；无音轨
- **兼容性**：需要浏览器支持 `captureStream` / `MediaRecorder`（Chrome 与 Electron 桌面版可用）；不支持时会给出提示

## 底图数据来源与许可

- **卫星底图**：NASA Blue Marble（`public/geo/blue-marble-*.jpg`），NASA 影像属公有领域
- **矢量底图**：Natural Earth 1:50m 海岸线与国界（`public/geo/ne_50m_*.geojson`），公有领域
- 本仓库代码**尚未声明开源许可**，如需开源请自行补充 `LICENSE`
