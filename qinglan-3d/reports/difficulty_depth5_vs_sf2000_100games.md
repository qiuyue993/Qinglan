# 难度校准：青岚 2.1 深度 5 vs Stockfish 19（Elo 2000、每步 50ms）

日期：2027-01-01  
问题：用户反馈「深度 5 也打不过」；用 SF19 限强 2000、每步 50ms 作为参照，青岚 2.1 固定深度 5 能不能赢？有多接近？

## 结论

**青岚 2.1 深度 5 并不弱：它在 100 局自然终局里拿到 25 胜 55 负 20 和（35.0%），只比这个设置下的 SF2000 低约 107 Elo（±63.9）。**

所以「深度 5 打不过」是很正常的结果——它不是给新手准备的难度；把它叫「大师」仍然名不副实（它大约只是 SF19 模拟 2000、50ms 这一档偏下一点的水平），但把它当「入门」也完全不对。之前认为「深度 5 只有 5 层所以很弱」的判断，这次被实测推翻了。

> 注意：`UCI_Elo=2000` 只是 Stockfish 自带的模拟限强档位，且 50ms 远短于它通常标定用的时限；这里的结论是**两个引擎之间的相对比较**，不能直接换算成人类等级分。

## 对局条件

| 项目 | 设置 |
| --- | --- |
| 青岚 | `engines/qinglan_2.1.exe` + `nn-62ef826d1a6d.nnue`；`go depth 5`（`depth=5 tc=inf`）；Threads 1、Hash 256 MB、无残局库 |
| Stockfish | `stockfish-windows-x86-64-universal.exe`（Stockfish 19）；`UCI_LimitStrength=true`、`UCI_Elo=2000`、每步 50ms（`st=0.05`，`timemargin=200` 防止工具把 50ms 的计时判成超时）；Threads 1、Hash 256 MB、无残局库 |
| 开局 | `qinglan-chess/tests/openings/8moves_v3.pgn`，随机顺序、取 8 步；每个开局交换先后手各下一盘 |
| 局数 | 100 局（50 个开局 × 2 种颜色） |
| 工具 | cutechess-cli 1.5.1，并发 4，单线程引擎 |
| 自然终局轮 | 不做 resign / draw 裁定；只由将死、和棋规则或 `maxmoves=200` 结束；随机种子 20270102 |
| 裁棋对照轮 | `-resign movecount=4 score=800`、`-draw movenumber=30 movecount=8 score=12`、`-maxmoves=160`；随机种子 20270101 |
| 平台 | Windows 10 x64，Intel Core i5-1145G7（4 核 8 线程），本机 |

对局文件（含完整着法与每步引擎评估/深度/用时）：

- 自然终局（主结果）：`games/2027-01-01_qinglan21_d5_vs_SF19-Elo2000_50ms_100games.pgn` / `.log`
- 裁棋对照：`games/2027-01-01_qinglan21_d5_vs_SF19-Elo2000_50ms_100games_adjudicated.pgn` / `.log`

## 结果

### 自然终局（主结果，100 局）

| 项目 | 数值 |
| --- | --- |
| 青岚 2.1 深度 5 | **25 胜 55 负 20 和** |
| 得分率 | **35.0%** |
| Elo 差（青岚 − SF2000） | **−107.5 ± 63.9**，LOS 0.0% |
| 和棋率 | 20.0% |
| 超时 | 0 次 |
| 裁棋 | 0 局（全部自然终局） |
| 青岚执白 | 14 胜 23 负 13 和（41.0%） |
| 青岚执黑 | 11 胜 32 负 7 和（29.0%） |
| 白方整体 | 46 胜 34 负 20 和（56.0%） |
| 每局长度 | 平均 161.1 plies，中位数 136，最长 384（192 回合） |
| 开局覆盖 | 27 种开局名 / 40 个 ECO |
| 结束方式 | 青岚胜 25 局全为将死；青岚负 55 局全为被将死；和棋为 17 次五十回合、1 次三次重复、2 次子力不足 |

#### 校验统计

- 青岚 2.1 共 7,647 步有效搜索，**每一步深度都恰好是 5**；每步中位用时 0.002s。
- SF19 共 7,663 步有效搜索；**中位深度 12（P10=9，P90=18）**；每步用时平均/中位都是 0.050s（P10=0.049s，P90=0.051s，最大 0.083s），说明 50ms 限制确实生效，且没有超时。
- SF 的「平均深度 20.74」被残局阶段的长将杀线拉高；看中位数和分位数更准确。

### 裁棋对照（100 局，仅作交叉检查）

| 项目 | 数值 |
| --- | --- |
| 青岚 2.1 深度 5 | 38 胜 53 负 9 和 |
| 得分率 | 42.5% |
| Elo 差 | −52.5 ± 66.4，LOS 5.8% |
| 青岚执白 / 执黑 | 20-28-2（42.0%）/ 18-25-7（43.0%） |
| 和棋率 | 9.0% |
| 超时 | 0 次 |
| 裁棋局数 | 83 / 100（余下 17 局为将死或自然和棋） |
| 平均每局 | 97.2 plies，中位 88；SF 中位深度 11 |

两轮方向一致：SF2000@50ms 都领先，但青岚深度 5 能拿到 35%–42.5%，且在两轮里都赢过 25–38 局。裁棋轮把弱方成绩抬高约 7.5 个百分点，所以主结果以自然终局的 35.0% / −107.5 Elo 为准。

## 怎么解读

1. **「深度 5 打不过」并不意外**。深度 5 对 SF2000@50ms 都能拿 35%、赢 25 局；它不是新手档，更接近「需要认真下、而且大概率还是打不过」的强敌。普通爱好者输给它很正常。
2. **当前的名字不准确**。「大师 / 高手」会被理解成人类称号；从这组数据看，深度 5 最多是个「挑战」档。以 SF19 Elo 2000 在 50ms 作为参照，它比这档低约 100 Elo——大概是业余强手 / 俱乐部水平附近，但这不是人类等级分实测。
3. **时限不能当难度**。把 SF 压到每步 50ms，它仍然中位搜到 12 层、能 55 胜 25 负击败深度 5；青岚的「满强度」在 1 秒时能搜到 18–19 层，和深度 5 完全不是一个量级。再低的时限也不会变成「入门」。
4. **下一步要标定整条梯子**。深度 2/3/4 没有在这次 100 局里测；按节点数它们远弱于深度 5（深度 2 约 70 节点、深度 4 约 160 节点、深度 5 约 605 节点），但实际棋力需要用同样条件各跑 100 局才能下结论。如果深度 2/3 仍打不过，或者差距不够平滑，就需要给低档加「漏着」/ 让子，而不是继续调深度或时限。
5. **UI 上的直接建议**（待定）：保留「入门 / 休闲 / 进阶 / 挑战」这类诚实的练习档名称，把「最强青岚」单独作为挑战档；默认档改为练习档而不是满强度。深度 5 叫「挑战」、并提示「接近 SF 模拟 2000@50ms，普通爱好者大概率会输」，会比「大师」诚实得多。

## 复现

```powershell
# 自然终局 100 局；需本机已有 cutechess-cli 1.5.1、Stockfish 19 与 8moves_v3.pgn
cutechess-cli.exe `
  -engine name="Qinglan 2.1 d5" cmd="D:\Users\Administrator\Desktop\qinglan-3d\engines\qinglan_2.1.exe" `
    dir="D:\Users\Administrator\Desktop\qinglan-3d\engines" proto=uci `
    option.Threads=1 option.Hash=256 option.NNUEFile=nn-62ef826d1a6d.nnue depth=5 tc=inf `
  -engine name="Stockfish 19 Elo2000" cmd="...\stockfish-windows-x86-64-universal.exe" proto=uci `
    option.Threads=1 option.Hash=256 option.UCI_LimitStrength=true option.UCI_Elo=2000 `
    st=0.05 timemargin=200 `
  -rounds 100 -repeat -concurrency 4 `
  -openings file="...\qinglan-chess\tests\openings\8moves_v3.pgn" format=pgn order=random plies=8 `
  -srand 20270102 -maxmoves 200 -recover -pgnout "result.pgn"
```

裁棋对照轮在此基础上加上 `-resign movecount=4 score=800 -draw movenumber=30 movecount=8 score=12 -maxmoves 160 -srand 20270101`。
