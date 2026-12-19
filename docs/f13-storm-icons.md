# F13 风暴图标动画素材 —— 专题调研

> 聚焦问题：F13（Force Thirteen）视频里的「会转的风暴图标」到底是什么、素材从哪来、能不能用、自己怎么做出同款。
> 配套阅读：[F13 风格动画可行性](f13-animation-feasibility.md)。本文件只谈图标/符号这一层。

## 1. 结论速览

1. **官方没有公开发布过图标素材包。** force-13.com 的 Products 只有卫星云图等产品；官网、GitHub、Wiki 均未见可下载的图标资产。图标是频道自制的美术资源。
2. **网上能拿到的「F13 图标」都是社区重制版**，主要发布在 Scratch（可下载 .svg/.png 单张），少数在 DeviantArt 等。它们只是对 F13 设计的临摹/复刻，**不是官方素材，也不带授权**。
3. **版权上不能直接用。** F13 团队成员在 Scratch 上明确表示图标受版权保护、不希望被用到别人的动画里；Scratch 项目默认的 CC BY-SA 只覆盖作者自己的创作，不能洗掉原设计的版权。署名/注明来源 ≠ 获得许可。
4. **推荐路线：照着结构自绘一套「F13 风格」图标。** 技术难度不高：图标就是「发光螺旋主体 + 可选外圈弧线/光环 + 等级字母」的分层矢量图，主体每帧转 3° 左右、光环层转 4° 左右、等级字母不转，再按强度切换造型/配色。
5. 已把最完整的一套社区重制（13 种强度 × 3 个图层 + 7 帧闪电，共 48 个文件）下载到本机临时目录，仅作**样式参照**：`%TEMP%\f13-icons-research\assets`（不在仓库内）。

## 2. F13 风暴图标长什么样

一个风暴在图上就是一个带光晕的「气旋符号」，**颜色、细节随强度等级变化**，等级同时用一个数字/字母标在图标上（不随图标旋转）。

| 等级 | 常见标记 | 图标特征（综合多套社区重制与 F13 评论区描述） |
| --- | --- | --- |
| 热带扰动/低压 | TD | 蓝色系，小号旋涡 + 蓝色外发光 |
| 热带风暴 | TS | 绿色系旋涡 + 绿光 |
| 1 级 | C1 | 黄/金色旋涡 |
| 2 级 | C2 | 橙色旋涡，开始出现**外圈弧线（Rings）** |
| 3 级 | C3 | 橙红，外圈弧线更明显 |
| 4 级 | C4 | 红色，多道外圈弧线（F13 评论里说的 "extra arcs"，像外围雨带） |
| 5 级 | C5 | 品红/粉，弧线 + 白色闪烁效果（flicker） |
| 6 级+ | C6… | 同一 C5 造型，换光晕色（紫/浅蓝/绿/橙…），社区称 hypercane / megacane |
| 副热带 | SD / SS | 紫色 / 浅绿，副热带低压/风暴专用造型 |
| 温带/残余 | EX / L / R | 白绿、浅青、灰，退化为低压/残余/温带气旋的弱化造型 |

其他观察：

- **旧版 vs 新版**：旧版（2017–2019）是扁平单层旋涡（TD 蓝外白内带 streak）；2020 年后逐步改版，高阶台风多了「外圈弧线/雨带」和更明显的发光/闪烁。F13 官网评论区有观众提到 "F13 UPDATED the icons… C4 图标多了 extra arcs"。
- **图标风格高度符号化**，不是写实云图：几条弯曲的臂 + 径向渐变光晕 + 少量白色高光。
- 具体色值各年代、各重制版都略有出入，没有「官方色表」。

## 3. 动画是怎么做的（从最完整的重制版拆出来的）

样本：Scratch 项目 [Icon Set 2.1.1 Minor Tweaks](https://scratch.mit.edu/projects/1220126048)（by TimothyTheSnake，2025-09）。它的结构最接近 F13 成片的「分层旋转」观感，共 11 个角色：

| 角色（图层） | 造型数 | 素材 | 作用 | 动画参数 |
| --- | --- | --- | --- | --- |
| `Storm` | 13 | 全 SVG | 发光旋涡主体 | `turn left 3°`（每帧/每循环） |
| `Rings` | 13（C2–C6、SS 为 SVG，其余为空 PNG） | SVG | 外圈弧线/光环，只在高等级有内容 | `turn left 4°` |
| `Category` | 13 | SVG | 等级数字/字母，**不旋转** | 无旋转脚本（保证字正着） |
| `lightning` | 7 | SVG | 闪电/闪光特效，可随机角度 | `point in direction` + `turn right`（变量角度） |
| `spin` | 2 | on/off | 开关/水印类辅助 | 随方向旋转 |
| 其余 | 1 | PNG | 水印、缩略图、EX 辅助层 | — |

- 造型顺序（Storm/Rings/Category 一致）：`R, L, EX, SD, SS, TD, TS, 1, 2, 3, 4, 5, 6`，即 1..6 对应 C1..C6。
- 整体缩放 `size = 148.75%`（Storm/Rings/Category），lightning 59.5%，watermark 50%。
- 几何规格（供自绘参考，单位≈Scratch 像素）：
  - Storm：约 `79.6 × 81.7` 的 viewBox；`radialGradient` 光晕（主色 → 透明度 0）+ 若干 `linearGradient` 白色臂（#fffcff → 透明）；Paper.js 导出路径。
  - Rings：约 `76.6–81.6` 见方，`stroke-width 7.5`，线性渐变（主色 → 透明）。
  - Category：数字约 `15 × 21.5`，填充+描边同色（如 C5 `#bf0081`），`stroke-width 1.25`；`EX`/`SS`/`L` 是文字。
  - lightning：7 帧白色（`#f7f7f7`）折线/光带。
- 另一些重制版（[282572273](https://scratch.mit.edu/projects/282572273)、[347910458](https://scratch.mit.edu/projects/347910458)）是**单张 2x 位图**按强度切换造型、不旋转——说明「旋转」不是图标素材自带的，而是使用方加的动画；我们做的时候把图标做成 SVG/Canvas，旋转在渲染时做即可。

### 配色参照（取自社区重制，非官方色值）

| 等级 | Storm 光晕/主色 | Category 字色 | Rings 渐变 |
| --- | --- | --- | --- |
| TD | `#008dff`（另有 `#00fbff` 高光） | `#0061bf` | — |
| TS | `#00ff16` | `#00bf10` | — |
| C1 | `#ffdf00` | `#bfa900` | — |
| C2 | `#ffa000` | `#bf8000` | `#ff9900` |
| C3 | `#ff6b00` | `#bf5c00` | `#ff4d00` |
| C4 | `#ff0000` | `#bf0000` | `#ff0000` |
| C5 | `#ff0099`（填充 `#ff0093`） | `#bf0081` | `#ff0099` |
| C6 | `#ff0099`（填充 `#000000`） | `#bf0081` | `#ff0099` |
| SD | `#5c00ff`（填充 `#5e00ff`） | `#4200bf` | — |
| SS | `#c1ffc6` | `#8fbf93` | — |
| EX | `#00ff15`（填充白） | `#000000` | — |
| L | `#7df9ff`（填充 `#b3ffff`） | `#000000` | — |
| R | `#818181` | `#000000` | — |

> 与本工程 `src/lib/storm.js` 的 Wikipedia 色（TD `#6EC1EA` … C5 `#A188FC`）不是一套；若要做「F13 观感」，图标用上面这套荧光色，底图/表格可保留现有色。

## 4. 素材在哪里取（社区重制版清单）

Scratch 搜索 `F13 icons` 能翻出几十个模拟器项目，真正**发布图标素材本身**的主要是下面这些：

| Scratch 项目 | ID | 作者 | 内容 |
| --- | --- | --- | --- |
| Icon Set 2.1.1 Minor Tweaks | [1220126048](https://scratch.mit.edu/projects/1220126048) | TimothyTheSnake | 最完整：Storm/Rings/Category 各 13 造型 + lightning 7 帧，全 SVG（本报告样本） |
| Icon Set 2.1 Armageddon Update / Icon Set 2.0 / Icon Set 19 | 1052209406 / 975471920 / 451724521 | TimothyTheSnake | 同系列旧版本（前者被 1220126048 remix） |
| 2017 F13 Icons Remade | [960580886](https://scratch.mit.edu/projects/960580886) | TimothyTheSnake | 2017 版：Storm/Category 各 12 SVG + lightning 7 SVG |
| 2017 F13 Icons Timothy-ified | [961188318](https://scratch.mit.edu/projects/961188318) | TimothyTheSnake | 2017 版另一套 |
| Make a hurricane season with the new F13 icons | [282572273](https://scratch.mit.edu/projects/282572273) | lenny1999floyd1999 | 新版单张 PNG：TD/TS/C1–C5/Remnant Low/Tropical Wave + Landfall 特效 |
| 2018 F13 Icons | [347910458](https://scratch.mit.edu/projects/347910458) | ayamanao | 2018 版 PNG：TD 9 张 + TD2 12 张 |
| F13 Icons Test | [802512142](https://scratch.mit.edu/projects/802512142) | TyphoonCake | 测试项目 |
| GET F13 ICONS!! V2 new arcs i forgot Ex! | [611733787](https://scratch.mit.edu/projects/611733787) | TinyYaya | 带「new arcs」的另一套 |

用法示例（社区模拟器里常见键位，做交互时可以直接借鉴）：`D`=TD、`Z`=SD、`F`=低压(L)、`G`=残余(X)、`X`=EX、`A`=SS、`S`=TS、`1..5`=C1..C5、`6..9`=C6..C9、`M`/`0`=megacane。

### 自己把素材拉下来的方法（已实测）

1. 取项目 JSON：`https://api.scratch.mit.edu/projects/<id>`（元数据）；直接请求 `https://projects.scratch.mit.edu/<id>` 会 403，需先向 `https://trampoline.turbowarp.org/api/projects/<id>` 拿 `project_token`，再请求 `https://projects.scratch.mit.edu/<id>?token=<token>`。
2. 遍历 `targets[].costumes[]`，每个 costume 有 `md5ext` 和 `name`；素材地址 `https://assets.scratch.mit.edu/internalapi/asset/<md5ext>/get/`。
3. 本次已按 `<角色>__<造型>.<ext>` 下载到 `%TEMP%\f13-icons-research\assets`（48 个：39 SVG + 9 PNG）。示例：`Storm__5.svg`、`Rings__5.svg`、`Category__5.svg`、`lightning__costume1.svg`。

> 注意：这些是 Scratch 上的**二创**，质量和准确度参差不齐（比如样本里 C6 的 Storm 填充是黑色，多半是作者的失误）。

## 5. 许可与合规

- F13 的图标/Logo 是受版权保护的美术作品。Scratch 上 @HyperSonic75（自称与 F13 合作）在一位用户的评论区写道："I'm going to request you don't use our icons in your animations… they're copyrighted for a reason." Scratch 论坛也有 "Is it copyright?" 的同类讨论。→ **不能因为「网上能下到」就打包进 CycloneStudio 或导出的视频里。**
- Scratch 项目默认以 CC BY-SA 2.0 共享，只约束项目作者自己的贡献，**不会让复刻的 F13 设计变成可商用**；重制者本人也未必有权再授权。
- 合规的做法只有三条：
  1. **自绘原创图标**（推荐）：只借鉴「发光旋涡 + 外圈弧线 + 等级字 + 旋转」这套风格语言，图形自己画，色表自己定；
  2. 通过 `contact@force-13.com` 或 Discord `discord.gg/forcethirteen` 联系 F13 取得书面许可（周期不可控）；
  3. 用公有领域素材（NOAA/NWS 天气符号）改造——但那种不是 F13 观感。

## 6. 自绘一套同款图标的落地建议

做成**参数化**的，一份代码生成全部等级，避免 13×3 张手绘图：

- `src/lib/storm-icons.js`：`stormIcon(level) -> { glow, arms, rings, glyph, glyphColor }`；输出 SVG 字符串或 Path2D。
  - 旋涡主体：2–4 条对数螺旋臂（`r = a·e^(bθ)` 采样成 path），`radialGradient` 光晕（主色→透明），白色细高光臂叠加。
  - 外圈弧线（C2+）：2–4 段带缺口圆环，`stroke-width ≈ 7.5/80`，渐变描边；等级越高弧段越多（C4 加 "extra arcs"）。
  - 等级字：加粗无衬线数字/字母，颜色取上表，**单独一层不旋转**。
  - C5/C6 特效：叠一层白色闪电/闪烁（可随机角度、每 N 帧亮一次）。
- 渲染：`drawStormIcon(ctx, x, y, level, { size, angle, pulse })`，每帧 `ctx.rotate(angle)` 只转主体与弧线层；角度按 `3°/帧 @30fps ≈ 90°/s`、弧线层 `4°/帧` 即可得到同款观感。
- 强度切换：改 `level` 即可整组换色换造型；过渡可 100–200ms 交叉淡入。
- 验收：做一个 14 等级的 SVG 总览图（contact sheet）给用户挑风格，再接入 `draw.js`。

## 7. 待用户拍板

1. 是否按上面方案**自绘**一套原创「F13 风格」图标（我可以直接做，先出 14 等级总览图）？
2. 要不要保留「外圈弧线 / 光环」层（只在高等级出现），还是先做简洁单层旋涡？
3. 等级色用上面这套荧光色，还是沿用工程现有的 Wikipedia 色？
4. 是否需要 C6–C9 / megacane 等社区扩展等级，还是只做官方 WMO 等级（TD/TS/C1–C5/副热带/温带/残余）？

> 用户已拍板（2026-12-19）：**用这套荧光配色自绘**。其余按默认：C2+ 保留外圈弧线层（C4/C5 加 extra arcs）；只做官方等级 + `UN` 灰色兜底，不做 C6–C9。

## 8. 已落地：自绘素材包

| 产物 | 说明 |
| --- | --- |
| `src/lib/storm-icons.js` | 纯函数生成器：`ICON_LEVELS`（13 级配色/几何）、`stormMarkup` / `ringsMarkup` / `glyphMarkup`、`stormIconLayerSvg(key, layer)`、`stormIconSvg(key)`、`iconKeyFor(point)`、`ICON_ROTATION` |
| `public/storm-icons/{storm,glyph}-<KEY>.svg` | 主体层 / 等级字层（13 级各一份） |
| `public/storm-icons/rings-<KEY>.svg` | 外圈弧线层，仅 C2–C5 有（C4/C5 多 3 段外圈细弧） |
| `public/storm-icons/icon-<KEY>.svg` | 三层合一的静态图标，共 43 个 SVG |
| `docs/storm-icons-preview.html` / `.png` | 自包含预览页（内联 SVG + SMIL 旋转）与截图 |
| `scripts/build-storm-icons.mjs` | 重新生成全部素材与预览页：`node scripts/build-storm-icons.mjs` |
| `tests/storm-icons.test.js` | 8 条单测：色表、弧线层分布、报点映射、SVG 合法性、主体造型（2 片月牙翼）、素材与模块一致 |

- 等级键：`TD TS C1 C2 C3 C4 C5 SD SS EX L R UN`，颜色取 §3 表格（UN 用 `#c0c0c0`）。
- 报点映射 `iconKeyFor`：TC 按强度；ST+TD → SD、ST 其余 → SS；EX → EX；DB → L；LO → R；未知 → UN。
- **主体造型（v4，两片月牙翼）**：按用户给的 F13 图标截图逐像素反推、用两段圆方程重画（v2 八瓣风车、v3 对数螺旋旋臂均已废弃）：
  - 两片相隔 180° 的**月牙翼**（`STORM_SHAPE.wing`，所有长度按 disc 归一）：外缘大圆 A 圆心 (−0.5097, −0.837)·disc、半径 1.98·disc，A 与圆盘**内切**（|cA| = rA − 1）：切点极角 58.66° 就是翼的起点，圆盘轮廓与翼外缘在这一点共用切线，所以是从圆平滑地长出旋臂、没有台阶或缺口；内缘切口圆 B 圆心 (−1.394, 0.196)·disc、半径 0.6202·disc，B 与 A 内切（|cB − cA| = rA − rB），切点即翼尖（r = 1.9173·disc @ 159.6°），再沿圆 B 内弧回到圆 B 与盘缘的交点（极角 149.3°），最后一条直弦藏在圆盘下面。
  - 叠放顺序：径向渐变光晕圆 → 两片月牙翼 → 主色圆盘 → 两道白色高光弧（`#ffffff` 渐隐）→ `#fffcff` 风眼。翼用主色填满、无描边；根部被后画的圆盘盖住，只露盘缘外的月牙。
  - 校验（参考图 TS 重测：白眼中心 (279, 62)、盘半径 31.6px）：外缘轮廓点对圆 A 的 rms ≈ 0.026·disc，内缘轮廓点对圆 B 的 rms ≈ 0.006·disc。
  - 画布从 100×100 改为 **viewBox `-10 -10 120 120`**（`ICON_MIN = -10`、`ICON_VIEW = 120`，圆心仍是 (50,50)）：翼尖最远 1.9173 × 30 = 57.5，必须留余量才不会被裁（50 + 57.5 = 107.5 ≤ 110）。
  - 注：调参后 `docs/storm-icons-preview.html` 与 `.png` 都用 `node scripts/build-storm-icons.mjs` + headless Chrome 一起重出。
- 每层都是 viewBox `-10 -10 120 120`、圆心 (50,50)；渐变 id 带 `si-<KEY>-` 前缀，多图标内联不冲突。
- 动画：主体 `3°/帧`、弧线层 `4°/帧`、等级字静止（`ICON_ROTATION`，30 fps）。
- **尚未接入 `draw.js`**：当前地图报点仍按 `storm.js` 的 Wikipedia 色画圆/方/三角；接入时需要把 SVG 层加载成 Image 再按角度旋转绘制（异步 + 导出 PNG 需等待加载），属于下一步。
