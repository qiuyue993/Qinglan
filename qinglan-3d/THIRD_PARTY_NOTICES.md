# 第三方组件与素材来源

青岚 2.1、2.0 与 1.7 引擎本体来自现有项目，原样复制在 `engines/` 内，没有修改；3D 界面只通过 Node/UCI 桥接调用它们。老的 `qinglan-chess\dist\qinglan\qinglan.exe`（1.7）也仍保留在原处。离线教练模式（`coach.py` / `coach_text.py`）使用本机 Python 和 `python-chess` 读取 PGN、驱动本地青岚并把引擎事实拼成中英文模板；它不调用外部语言模型，也不联网。

## 随 GUI 自带的引擎与网络

| 文件 | 来源 / 版本 | 许可 | 许可与声明副本 |
| --- | --- | --- | --- |
| `engines/qinglan_2.1.exe` | Qinglan 2.1（`qinglan-search-complete` 分支 `search-complete`） | MIT（Qinglan Project） | `engines/LICENSE-qinglan-2.1.txt`、`engines/THIRD_PARTY_NOTICES-qinglan-2.1.md` |
| `engines/qinglan_2.0.exe` | Qinglan 2.0（`qinglan-search-modern` 分支 `search-rewrite`） | MIT（Qinglan Project） | `engines/LICENSE-qinglan-2.0.txt`、`engines/THIRD_PARTY_NOTICES-qinglan-2.0.md` |
| `engines/qinglan_1.7.exe` | Qinglan 1.7（`qinglan-chess/dist/qinglan`） | MIT（Qinglan Project） | `engines/LICENSE-qinglan-1.7.txt`、`engines/THIRD_PARTY_NOTICES-qinglan-1.7.md` |
| `engines/nn-62ef826d1a6d.nnue` | Official Stockfish `networks` 的 SF13 默认 SFNNv1 网络 | CC0 | 来源：<https://github.com/official-stockfish/networks> |

各文件的大小、SHA-256 与加载方式见 `engines/README.md`。3-4-5 Syzygy 残局库没有复制到 GUI 里，仍按需引用 `qinglan-chess\tools\vendor\syzygy\3-4-5`。

## 运行时依赖（均已复制到 `public/vendor/`，不依赖外网 CDN）

| 组件 | 版本 | 用途 | 许可 | 许可文件 |
| --- | --- | --- | --- | --- |
| [Three.js](https://threejs.org/) | 0.188.0 | WebGL2 渲染、轨道相机、程序化棋子/木质材质 | MIT | `public/vendor/three/LICENSE.txt` |
| Three.js `OrbitControls.js` | 0.188.0 | 鼠标旋转、缩放视角 | MIT | 同上 |
| Three.js `RoundedBoxGeometry.js` | 0.188.0 | 倒角棋盘、桌面和控件细节 | MIT | 同上 |
| Three.js `BufferGeometryUtils.js` | 0.188.0 | 合并棋子几何体，减少绘制调用 | MIT | 同上 |
| [chess.js](https://github.com/jhlywa/chess.js) | 1.4.0 | 完整国际象棋规则判定（合法着法、将军、将死、和棋、易位、吃过路兵、升变、SAN） | BSD-2-Clause | `public/vendor/chess/LICENSE.txt` |

## 开发/测试依赖（不参与页面运行）

| 组件 | 版本 | 用途 | 许可 |
| --- | --- | --- | --- |
| playwright-core | 1.66.1 | 浏览器自动化验收，不随页面下载 | Apache-2.0（`tests/PLAYWRIGHT-LICENSE.txt`） |

测试直接调用本机已安装的 Microsoft Edge / Chrome，不需要额外下载浏览器。

## 本地教练模式的 Python 依赖（未内嵌）

| 组件 | 版本 | 用途 | 许可 | 获取方式 |
| --- | --- | --- | --- | --- |
| [python-chess](https://github.com/niklasf/python-chess) | 1.11.2 | 离线教练读取 PGN、校验着法、驱动本地 UCI 引擎并生成报告事实 | GPL-3.0+ | 本机 Python 环境已安装；不随项目复制 |

本目录整体按 **GPL-3.0-or-later** 分发，完整许可文本见 `LICENSE`。`python-chess` 只被 `coach.py` 导入，不参与对弈桥接或 3D 页面运行，也没有被复制进本目录或引擎发行包；它作为 GPL-3.0+ 的运行时依赖由使用者的 Python 环境提供，许可文本与对应源码见 <https://github.com/niklasf/python-chess>。仓库根目录的引擎源码、引擎 release 与测试数据仍按 MIT 许可发布。

## 3D 模型、贴图与界面素材

- 全部 Staunton 风格棋子（兵、马、象、车、后、王）由 `public/js/pieces.js` 使用 Three.js 的 64 段旋转体、圆环珠饰、球体、倒角方盒、挤压马头轮廓与小圆冠尖等几何体程序化生成。
- 胡桃木棋盘、象牙白 / 深墨绿黑棋子的颜色与哑光材质、明亮摄影棚式舞台、桌面木纹、森林绿选区/上一步/合法落点/吃子/将军标记、坐标标签、提示箭头和界面图标均由本项目的代码或内联 SVG 生成。
- 3D 场景只使用漫反射材质（Three.js `MeshLambertMaterial` / `MeshBasicMaterial`），不加载环境贴图，也不使用高光/清漆层或投影阴影。
- 首页 Hero 图 `public/assets/hero-board.png`（中文界面）与 `public/assets/hero-board-en.png`（English 界面）都是本项目在实际运行界面中截取的产品截图，分别随 中文 / English 界面显示；它们不是外部图片或第三方素材。
- 没有使用外部模型（glTF/OBJ 等）、外部图片、商业棋具贴图或外链字体；界面使用系统自带的无衬线字体（Segoe UI / 微软雅黑 / PingFang SC 等回退链），不加载网络字体。
- 场景整体设计、布局与代码为本项目原创；除上表依赖外没有复制其他项目的素材。
