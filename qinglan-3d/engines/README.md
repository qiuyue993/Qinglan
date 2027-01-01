# 青岚引擎副本（随 3D GUI 自带）

`qinglan-3d` 默认使用这里的青岚 2.1，同时保留青岚 2.0 与青岚 1.7 供随时切换。
三枚二进制都是从现有构建原样复制的，没有改动；老的 `qinglan-chess\dist\qinglan\qinglan.exe`
和桌面 `chess-site\qinglan`（8139）都仍在原处。

| 文件 | 版本 / 用途 | 大小 | SHA-256 |
| --- | --- | ---: | --- |
| `qinglan_2.1.exe` | 青岚 2.1（补齐搜索完整性；需配合下面的 SFNNv1 网络） | 583,680 | `CD1EAEC5B47781F454287B3E37114C0EA38212E8EF41AF8857D828E05D95366A` |
| `qinglan_2.0.exe` | 青岚 2.0（搜索重写版；需配合下面的 SFNNv1 网络） | 580,096 | `BCC77054EA9907D10D1249FA87503CF58E24AA0B59F05A818CB8A9C9EB0055E1` |
| `qinglan_1.7.exe` | 青岚 1.7（经典 HCE 版，不需要网络） | 510,464 | `2B5B87E96062AD40A638FE66798E664D7CFE7D87EBC86456682AC0793C7F6FB2` |
| `nn-62ef826d1a6d.nnue` | Stockfish 13 默认 SFNNv1 网络，2.1 / 2.0 的评估网络 | 21,022,697 | `62EF826D1A6D11B9E814188025AA02A60815C037292E0EF9BBB9BF4F724E5E63` |

## 来源

- `qinglan_2.1.exe`：`E:\qinglan-nnue\search\bin\qinglan_2.1.exe`，对应
  `qinglan-search-complete` 分支 `search-complete`（B1 提交 `fab0265`，2.1 版本提交 `f642eef`）。
  在 2.0 基础上补齐静态评估型 TT、LMR 反向 SEE 项、精确 discovered-check 延伸和延迟 quiet 打分。
  UCI 名字 `Qinglan 2.1`；`bench 10` = 325,027 节点。
- `qinglan_2.0.exe`：`E:\qinglan-nnue\search\bin\qinglan_2.0.exe`，对应
  `qinglan-search-modern` 分支 `search-rewrite`（版本提交 `f15d12f`）。
  UCI 名字 `Qinglan 2.0`；`bench 10` = 306,995 节点。
- `qinglan_1.7.exe`：`qinglan-chess\dist\qinglan\qinglan.exe`（v1.7 发行构建）。
  UCI 名字 `Qinglan 1.7`；纯 HCE，不加载 NNUE。
- `nn-62ef826d1a6d.nnue`：Official Stockfish `networks` 的 SF13 默认网络（CC0），
  本地取自 `E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`。青岚 2.1 与 2.0 通过
  UCI 选项 `NNUEFile` 加载它。

青岚引擎本体为 MIT License，随副本附带许可与第三方声明：

- `LICENSE-qinglan-2.1.txt`、`THIRD_PARTY_NOTICES-qinglan-2.1.md`：2.1 副本对应的许可/声明；
- `LICENSE-qinglan-2.0.txt`、`THIRD_PARTY_NOTICES-qinglan-2.0.md`：2.0 副本对应的许可/声明；
- `LICENSE-qinglan-1.7.txt`、`THIRD_PARTY_NOTICES-qinglan-1.7.md`：1.7 副本对应的许可/声明；
- 网络为 CC0（Official Stockfish `networks`）。

## 选项与使用

- 桥接启动引擎后设置 `Hash`、`Move Overhead`、`SyzygyPath`；2.1 与 2.0 额外设置
  `NNUEFile` 为同目录网络。1.7 没有 `NNUEFile` 选项，不会发送。
- 2.1 / 2.0 不加载网络也能启动，但棋力会明显下降；GUI 会自动带上同目录的
  `nn-62ef826d1a6d.nnue`。移动引擎时请把网络文件一起带上。
- 3-4-5 子 Syzygy 残局库没有复制进来（约 938 MB），仍按需引用
  `qinglan-chess\tools\vendor\syzygy\3-4-5`；可用 `QINGLAN_SYZYGY` 覆盖。
- 所有路径都可以用环境变量覆盖，详见根目录 `README.md`：
  `QINGLAN_21_EXE`、`QINGLAN_21_NNUE`、`QINGLAN_20_EXE`、`QINGLAN_20_NNUE`、
  `QINGLAN_17_EXE` / `QINGLAN_EXE`、`QINGLAN_ENGINE`（默认 2.1）。

校验示例：

```powershell
Get-FileHash .\engines\* -Algorithm SHA256
```
