# 青岚 Qinglan · 引擎与 3D 网页工作台

**独立实现的 C++17 UCI 国际象棋引擎，以及带离线教练的「青岚棋局」3D 国际象棋网站。**

![青岚棋局 3D 网页工作台](qinglan-3d/tests/output/home.png)

## 3D 网页工作台（`qinglan-3d/`）——先看这里

「青岚棋局」是本仓库的 3D 国际象棋网站：**首页 → 开始对弈 → 3D 对弈工作台**，中英双语，带离线教练复盘、历史对局、PGN 导入导出。站点默认使用内置的青岚 2.1 / 2.0 / 1.7 与 NNUE 网络，全部在本机运行，不联网。

- **复盘优先**：教练报告里有关键失误、对手机会、做得不错的地方、练习建议与完整杀棋线；后续路线见 [qinglan-3d/ROADMAP.md](qinglan-3d/ROADMAP.md)。
- **Porcelain × Forest** 明亮摄影棚式 3D 舞台；胡桃木棋盘、象牙白 / 深墨绿黑棋子，中英界面一键切换。
- 引擎二进制、NNUE、前端依赖与验收截图都在 `qinglan-3d/` 里，clone 后 **无需 `npm install`** 即可运行。

**快速开始（Windows）**：双击 `qinglan-3d/start-qinglan-3d.bat`；或：

```powershell
cd qinglan-3d
node server.mjs
# 打开 http://127.0.0.1:8140/
```

需要 Node.js 18+、Python 3；离线教练还需要 `pip install python-chess`（GPL-3.0+）。前端库已内嵌在 `qinglan-3d/public/vendor/`。完整说明、许可与验收记录见 [qinglan-3d/README.md](qinglan-3d/README.md)。

**许可**：`qinglan-3d/` 目录（含离线教练）整体按 **GPL-3.0-or-later** 分发，见 [qinglan-3d/LICENSE](qinglan-3d/LICENSE)；仓库根目录的引擎源码、测试数据与发布包仍按 MIT 许可分发，详见 [LICENSE](LICENSE) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 引擎 Qinglan 2.1

**一个独立实现的 C++17 UCI 国际象棋引擎。**

Qinglan 的棋盘表示、着法生成、UCI、置换表、NNUE 加载/推理和 Syzygy 封装都是自己写的；搜索核心按 **Stockfish 13 的设计**重写（SF13 式历史表、分阶段 MovePicker、RFP/NMP verification/ProbCut/IIR、奇异延伸、SF13 式 LMR、单一 root/aspiration/MultiPV 循环和 qsearch 首层 quiet checks）。评估使用 **Stockfish 13 默认 SFNNv1 网络**（CC0，不是青岚自训的网络）。

> UCI 名称：`Qinglan 2.1`　｜　协议：UCI　｜　规则：标准国际象棋（不支持 Chess960）　｜　验证平台：Windows x64（CMake + MSVC）

## 2.1 更新摘要

- 在 2.0 的基础上补齐：静态评估型 TT 存储（eval-only）、LMR 反向着法 SEE 项、精确 discovered-check 延伸、延迟 quiet 打分（SF13 的 `QUIET_INIT` 行为）。
- 固定深度 10 对内部参照 E1（同一 SFNNv1 网络）：E1 优势从 2.0 的 **+41.9 ± 47.4 Elo** 缩小到 2.1 的 **+10.4 ± 46.9 Elo**（100 局）。
- 计时 `2+0.02` 对 2.0 基线（4 线程、Hash 256、双方同一套 35 组 Syzygy 表）：**24 胜 14 负 62 和**，2.1 视角 **+34.9 ± 42.0 Elo**，0 超时 / 0 非法着法。
- WAC 300 题（每题 `ucinewgame`、单线程、Hash 64）：深度 10 **215/300**、深度 12 **235/300**、深度 18 **281/300（93.7%）**；2.0 同深度为 204/224/274，经典 1.7 在 d10/d12 为 246/266。
- `bench 10`：**325,027 节点**（2.0 为 306,995，+5.9%）。

完整改动、固定深度/计时/WAC 数据和未采用项见 [SEARCH_COMPLETE_TEST.md](SEARCH_COMPLETE_TEST.md)。

## 棋力参考

下面这些是**公平条件**下的短对局：双方 1 线程、Hash 256、双方挂同一套随包 35 组 Syzygy 表、无引擎开局书，每个对手 20 局（`-repeat`，种子 20270101，2 并发，maxmoves 220，resign 900/4，draw 12/8/30，100 ms 时间余量）。Clarity/Xiphos 用 `1+1`，Vajolet/Bitfox/SF13 用 `2+1`。

| 对手 | CCRL 参考（近似） | 结果（青岚视角） | 青岚 Elo |
|---|---|---:|---:|
| Clarity 3.0.0 | 40/15 ≈3102；Blitz ≈3133 | 19 胜 0 负 1 和 | 极大（无界） |
| Xiphos 0.6 | 40/15 ≈3301；Blitz ≈3355 | 14 胜 0 负 6 和 | +301.3 ± 161.0 |
| Vajolet2 3.2 | Blitz ≈3398 | 8 胜 1 负 11 和 | +127.0 ± 103.2 |
| Bitfox 3.0.0 | Blitz ≈3500 | 7 胜 0 负 13 和 | +127.0 ± 84.9 |
| **Stockfish 13 满血** | Blitz ≈3662 | **0 胜 6 负 14 和** | **−107.5 ± 78.2** |

- 五组共 100 局：**48 胜 7 负 45 和**。按这些样本，2.1 在快棋条件下大约是 **3500–3550 Blitz 档**，比满血 SF13 低约 100 Elo；青岚执白对 SF13 10 盘全和，6 盘负局都执黑。
- 对手的用时和深度都核对过：例如对 Clarity 平均 0.941 s/步、深度 19.07；Xiphos 0.993 s、20.30；Vajolet 1.010 s、19.04；Bitfox 1.009 s、20.74；SF13 0.905 s、**23.43**。青岚平均 0.87–0.89 s/步，深度 18.5–21.5。没有超时或非法着法。
- 重要限制：每个对手只有 20 局（误差 ±78–161 Elo），**不是正式 CCRL 等级分**；对手来自 CCRL 单 CPU 榜，但开局书/硬件条件与 CCRL 不完全相同。SF13 对手是用官方 SF13 源码自行编译的 AVX2 构建（单线程 nps ≈1.5M），无强度限制；相关 SF13 网络同为本仓库使用的默认网络。
- 对局 PGN/日志在 `tests/results/`：`tc1p1_qinglan21_vs_clarity300_20.*`、`tc1p1_qinglan21_vs_xiphos06_20.*`、`tc2p1_qinglan21_vs_vajolet32_20.*`、`tc2p1_qinglan21_vs_bitfox300_20.*`、`tc2p1_qinglan21_vs_sf13full_20.*`。

## 下载

从本仓库的 **Releases** 页面下载 `Qinglan-2.1-win64.zip`，其中包含：

- `qinglan_2.1.exe`
- `nn-62ef826d1a6d.nnue`（SF13 默认网络，CC0）
- `syzygy/`（随包 35 组 3–4 子 + 部分 5 子表，约 4.1 MB）
- `README.md`、`LICENSE`、`THIRD_PARTY_NOTICES.md`

完整 3–4–5 子 Syzygy 表（约 938 MB）不随包，可用 `tools/download_syzygy.py` 下载，或把 `SyzygyPath` 指向已有目录。

## 构建

要求：CMake 3.16+、C++17 编译器。Windows x64 使用 Visual Studio 2022 验证：

```powershell
cmake -S . -B build -G "Visual Studio 17 2022" -A x64
cmake --build build --config Release --target qinglan core_test gives_check_test --parallel 4
```

产物在 `build\Release\`：`qinglan.exe`、`core_test.exe`、`gives_check_test.exe`。Linux/macOS 理论可用同一份 CMake 工程构建，但本次发布只在 Windows x64 上验证过。

运行测试：

```powershell
.\build\Release\core_test.exe
.\build\Release\gives_check_test.exe
python tests\uci_smoke.py --engine build\Release\qinglan.exe
```

`uci_smoke.py` 需要 Python 3；部分 `tools` 脚本（对弈、WAC）需要 Python 的 `chess` 包。WAC 套件在 `tests/suites/wacnew.epd`，运行示例：

```powershell
python tools\tactics.py tests\suites\wacnew.epd --engine build\Release\qinglan.exe --depth 18 --threads 1 --hash 64 --option NNUEFile=<path>\nn-62ef826d1a6d.nnue --fresh-each
```

## 使用

引擎是标准 UCI 程序。启动后需要设置网络文件；若使用发布包并保持 `syzygy/` 在 exe 同目录，它会自动加载表库。一个最小 UCI 交互：

```text
uci
setoption name Hash value 256
setoption name Threads value 1
setoption name NNUEFile value C:\path\to\nn-62ef826d1a6d.nnue
setoption name SyzygyPath value C:\path\to\syzygy
isready
position startpos
go wtime 60000 btime 60000 winc 1000 binc 1000
```

主要 UCI 选项：`Hash`、`Threads`、`MultiPV`、`Move Overhead`、`Ponder`、`SyzygyPath`、`NNUEFile`。支持 `go depth/nodes/movetime/wtime/btime/winc/binc`、`stop`、`ponderhit`、`searchmoves`、`ucinewgame`。默认没有开局书。

`bench 10` 复现：

```powershell
"uci
setoption name NNUEFile value <path>\nn-62ef826d1a6d.nnue
setoption name Threads value 1
setoption name Hash value 64
isready
bench 10
quit" | .\build\Release\qinglan.exe
```

预期 `Nodes searched : 325027`。

## 仓库结构

```text
src/                引擎源码（board / movegen / search / NNUE / TT / UCI / Syzygy）
third_party/fathom/ Fathom Syzygy 探测库（MIT）
syzygy/             随包 35 组 Syzygy 表（3–4 子 + 部分 5 子）
tests/              core_test、gives_check_test、UCI 冒烟、WAC、对局 PGN/日志
tools/              duel.py / tactics.py / bench_ab.py / download_syzygy.py 等
docs/               历史 README、CCRL 提交说明、发布说明
qinglan-3d/         3D 网页工作台（GPL-3.0-or-later；含三版引擎、NNUE、离线教练与验收截图）
SEARCH_COMPLETE_TEST.md  2.1 搜索改动、固定深度/计时/WAC、公平赛与已知限制
SEARCH_REWRITE_TEST.md   2.0 搜索重写设计与原始对局记录
BENCHMARKS.md       历史基准、测试与对局记录
```

## 来源、许可与限制

- **许可证**：引擎源码、测试数据与发布包为 [MIT License](LICENSE)；`qinglan-3d/` 3D 网页工作台（含离线教练）整体为 **GPL-3.0-or-later**，见 [qinglan-3d/LICENSE](qinglan-3d/LICENSE)。第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [qinglan-3d/THIRD_PARTY_NOTICES.md](qinglan-3d/THIRD_PARTY_NOTICES.md)。
- **Stockfish 13**：搜索设计参考 Stockfish 13；**本仓库不包含 Stockfish 源码**。默认网络 `nn-62ef826d1a6d.nnue` 来自 [official-stockfish/networks](https://github.com/official-stockfish/networks)，为 CC0 许可；它不是青岚自训的网络。
- **Fathom**（Syzygy 探测）：MIT，见 `third_party/fathom/LICENSE`。
- **PeSTO** 评估表：CC BY-SA 3.0（见 `THIRD_PARTY_NOTICES.md`）。经典评估仍保留作回退；2.1 默认使用 NNUE。
- **测试材料**：WAC 来自 Arasan；`8moves_v3.pgn` 来自 `official-stockfish/books`；Stockfish/cutechess 只作为外部陪练，不随包。
- **CCRL**：尚未提交官方测试。因为使用 SF13 官方 CC0 网络而不是自训 NNUE，部分测试者可能对原创性有疑问；详见 [docs/CCRL_SUBMISSION.md](docs/CCRL_SUBMISSION.md)。
- **已知限制**：qsearch recapture 限制和 r50c TT 修正未采用；没有完整 3-4-5 表随包；没有开局书；不支持 Chess960；固定深度等深度精度仍略低于 E1/SF13，但计时效率更高。更多细节和未采用实验见 `SEARCH_COMPLETE_TEST.md`、`SEARCH_REWRITE_TEST.md`、`BENCHMARKS.md`。
