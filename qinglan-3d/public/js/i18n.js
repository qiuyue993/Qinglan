// Bilingual copy for the Qinglan Chess workspace (Chinese default / English).
//
// Static markup carries data-i18n keys whose value is the Chinese source text;
// applyStaticLanguage() swaps those nodes and attributes in place. Dynamic UI
// goes through t() in app.js, using the same dictionary. Keeping the Chinese
// text as the key makes the default render byte-for-byte identical and makes
// missing translations easy to spot.

export const EN = {
  // ---- Brand, navigation and home ----------------------------------------
  '青岚棋局': 'Qinglan Chess',
  '首页': 'Home',
  '对弈': 'Play',
  '历史对局': 'History',
  '关于': 'About',
  'QINGLAN CHESS': 'LOCAL CHESS WORKSPACE',
  'QINGLAN CHESS · 本地国际象棋工作台': 'QINGLAN CHESS · LOCAL CHESS WORKSPACE',
  '开始对弈': 'Start a game',
  '查看历史对局': 'View history',
  '开始新对局': 'New game',
  '继续当前对局': 'Resume game',
  '新对局': 'New game',
  '返回当前对局': 'Back to current game',
  '本地引擎': 'Local engine',
  '青岚 2.1': 'Qinglan 2.1',
  '青岚 2.0': 'Qinglan 2.0',
  '青岚 1.7': 'Qinglan 1.7',
  '青岚': 'Qinglan',
  'SFNNv1 · 已就绪': 'SFNNv1 · ready',
  '教练复盘': 'Coach review',
  '评估 −0.07 → −1.30': 'Eval −0.07 → −1.30',
  '下一盘好棋，': 'Play a good game,',
  '也看懂每一手。': 'and understand every move.',
  '青岚棋局把一台强力的本地引擎、一张可触摸的 3D 棋盘和一位离线双语教练放进同一个安静的工作台。没有广告，没有等待，只有棋盘与思考。':
    'Qinglan Chess brings a strong local engine, a tactile 3D board and an offline bilingual coach into one quiet workspace. No ads, no waiting — just the board and your thinking.',
  '为认真下棋的人而设计': 'Built for people who take chess seriously',
  '不追求浮夸的装饰，只把对弈、复盘和专注需要的东西做到位。':
    'No decorative excess — just what playing, reviewing and staying focused actually need.',
  '青岚 2.1 引擎': 'Qinglan 2.1 engine',
  'SF13 灵感的现代搜索核心，搭配 SFNNv1 评估网络，在本机完成每一步计算。':
    'A modern search core inspired by SF13, paired with the SFNNv1 evaluation network — every move computed on this machine.',
  '看得见的 3D 棋盘': 'A 3D board you can see and touch',
  '可旋转、缩放的真实 3D 棋具；点击或拖拽走子，落子与吃子都有清晰反馈。':
    'Real 3D pieces you can rotate and zoom; click or drag to move, with clear feedback for every placement and capture.',
  '离线双语教练': 'Offline bilingual coach',
  '固定深度分析每个局面，用中文或 English 说明关键失误、最佳回应与完整杀棋线。':
    'Fixed-depth analysis of every position, explaining key mistakes, best replies and complete mate lines in Chinese or English.',
  '完全本地运行': 'Fully local',
  '引擎、棋盘与复盘都在你的电脑上完成；无需注册账号，也不上传对局。':
    'The engine, board and review all run on your computer. No account, no uploads.',
  '三步，进入状态': 'Three steps to the board',
  '选择对局': 'Set up the game',
  '执子、强度、引擎与每步时限，在一次清晰的设置里全部选好。':
    'Choose your side, strength, engine and time per move in one clear setup.',
  '专注对弈': 'Focus on the game',
  '宽阔的 3D 棋盘配一条精简操作栏；悔棋、提示、翻转与复盘随手可用。':
    'A wide 3D board with one slim action bar: undo, hint, flip and review are always within reach.',
  '赛后复盘': 'Learn from every game',
  '一键生成教练报告：转折点、关键失误、完整杀棋线与练习建议，中英双语。':
    'Generate a coach report in one click: turning points, key mistakes, complete mate lines and practice advice, in Chinese or English.',
  '准备好，和青岚下一盘了吗？': 'Ready for a game with Qinglan?',
  '选好执子与强度，剩下的交给棋盘。': 'Choose your side and strength — the board can take it from there.',
  '本地引擎': 'Local engine',
  '3D 棋盘': '3D board',
  '无需联网': 'Offline by design',

  // ---- Setup -------------------------------------------------------------
  'NEW GAME · 新对局': 'NEW GAME',
  '选择你的对局': 'Choose your game',
  '按自己的节奏选好执子、对手强度和思考时间。所有计算都在本机完成。':
    'Pick your side, opponent strength and thinking time at your own pace. Everything is computed on this machine.',
  '你有一盘当前对局': 'You have a game in progress',
  '开始新对局会替换它；也可以先回到当前对局继续。':
    'Starting a new game will replace it; you can also go back and continue.',
  '你执哪一方': 'Which side are you playing?',
  '执白先手，执黑后手；青岚执另一方。': 'White moves first, Black second; Qinglan plays the other side.',
  '白方': 'White',
  '先手 · 你走第一步': 'First move · you start',
  '黑方': 'Black',
  '后手 · 青岚先走第一步': 'Second move · Qinglan starts',
  '对手强度': 'Opponent strength',
  '从轻松练习到满强度实战，随时可以换一档。': 'From a relaxed practice game to full strength — pick any level.',
  '新手': 'Beginner',
  '深度 2': 'Depth 2',
  '熟悉规则': 'Learn the rules',
  '进阶': 'Intermediate',
  '深度 3': 'Depth 3',
  '轻松练习': 'Casual practice',
  '高手': 'Advanced',
  '深度 4': 'Depth 4',
  '认真思考': 'A serious game',
  '大师': 'Master',
  '深度 5': 'Depth 5',
  '需要实力': 'For strong players',
  '满强度': 'Full strength',
  '不适用': 'N/A',
  '青岚 2.1 · 每步 1 秒': 'Qinglan 2.1 · 1 s',
  '推荐': 'Recommended',
  '引擎版本': 'Engine version',
  '三版青岚都内置在本机，可随时对比不同搜索与评估。':
    'All three Qinglan engines are built in locally, ready to compare search and evaluation.',
  '搜索完整性更新': 'More complete search',
  'SFNNv1 · 推荐': 'SFNNv1 · Recommended',
  '搜索重写版': 'Rewritten search core',
  '经典 HCE 版': 'Classic HCE build',
  '无需网络': 'No network needed',
  '搜索更完整 · SFNNv1': 'More complete search · SFNNv1',
  '新搜索核心 · SFNNv1': 'New search core · SFNNv1',
  '经典 HCE 评估': 'Classic HCE evaluation',
  '每步时限': 'Time per move',
  '满强度下每步思考时间；深度档位按搜索深度走子，不使用时限。':
    'Thinking time per move at full strength; depth levels search to a fixed depth and ignore the clock.',
  '0.3 秒': '0.3 s',
  '快棋': 'Quick',
  '0.5 秒': '0.5 s',
  '1 秒': '1 s',
  '标准': 'Standard',
  '1.5 秒': '1.5 s',
  '2.5 秒': '2.5 s',
  '长考': 'Long',
  '5 秒': '5 s',
  '深思': 'Deep',
  '运行方式': 'Runtime',
  '默认单线程更省 CPU；需要更快响应时可切换到 4 线程。':
    'Single thread saves CPU by default; switch to 4 threads for faster replies.',
  '单线程': 'Single thread',
  '省 CPU · 默认开启；关闭后使用 4 线程': 'Saves CPU · on by default; switch off for 4 threads',
  '对局摘要': 'Game summary',
  '你执': 'You play',
  '对手': 'Opponent',
  '强度': 'Strength',
  '线程': 'Threads',
  '开始对局': 'Start game',
  '对局全程在本机完成，无需联网。对局中可随时悔棋、提示与复盘。':
    'The whole game runs locally, no network needed. Undo, hints and review are available at any time.',
  '小提示': 'Tip',
  '选择执黑时，青岚会先走第一步。开始新对局会保留你的历史记录。':
    'If you play Black, Qinglan moves first. Starting a new game keeps your saved history.',

  // ---- Game workspace: static labels -------------------------------------
  '正在准备对局': 'Preparing your game',
  '布置 3D 棋盘并连接本地引擎…': 'Setting up the 3D board and connecting to the local engine…',
  '无法启用 3D 渲染': 'Unable to enable 3D rendering',
  '需要支持 WebGL2 的桌面浏览器。请开启浏览器硬件加速，或换用最新版 Chrome / Edge 后重试。':
    'A desktop browser with WebGL2 is required. Enable hardware acceleration or try the latest Chrome / Edge, then reload.',
  '你的回合': 'Your turn',
  '白方视角': 'White view',
  '黑方视角': 'Black view',
  '青岚引擎尚未连接': 'Qinglan engine is not connected',
  '本机桥接可能仍在启动，稍候再试。': 'The local bridge may still be starting. Please try again in a moment.',
  '重新连接': 'Reconnect',
  '对局结束': 'Game over',
  '将死': 'Checkmate',
  '和棋': 'Draw',
  '逼和': 'Stalemate',
  '你赢了': 'You won',
  '你输了': 'You lost',
  '复盘本局': 'Review game',
  '导出棋谱': 'Export PGN',
  '再来一局': 'Play again',
  '悔棋': 'Undo',
  '提示': 'Hint',
  '翻转视角': 'Flip view',
  '复盘': 'Review',
  '返回对局': 'Back to game',
  '执黑 · UCI 桥接': 'Black · UCI bridge',
  '当前状态': 'Current status',
  '轮到你走': 'Your move',
  '你执白 · 点击棋子或直接拖拽': 'You are White · click a piece or drag it',
  '你执白': 'You are White',
  '等待评估': 'Waiting for evaluation',
  '评估条实时更新': 'Live evaluation',
  '青岚走子搜索': 'Qinglan move search',
  '仅正式走子': 'Move searches only',
  '深度': 'Depth',
  '节点': 'Nodes',
  '等待青岚走子搜索': "Waiting for Qinglan's move search",
  '着法记录': 'Moves',
  '共 0 手': '0 plies',
  '回合': 'Move',
  '棋局从第一步开始。': 'Moves will appear here from move 1.',
  '执白': 'White',
  '白方 · 点击或拖拽走子': 'White · click or drag to move',
  '本地青岚 2.1 · UCI 桥接': 'Local Qinglan 2.1 · UCI bridge',
  '青岚棋局需要启用 JavaScript 才能运行。': 'Qinglan Chess needs JavaScript enabled to run.',

  // ---- About -------------------------------------------------------------
  'ABOUT · 关于': 'ABOUT · QINGLAN',
  '关于青岚棋局': 'About Qinglan Chess',
  '一个本地优先的 3D 国际象棋工作台：认真对弈，也认真复盘。':
    'A local-first 3D chess workspace: play seriously, review seriously.',
  '为专注而做': 'Made for focus',
  '青岚棋局没有复杂的社交、任务或广告。它把注意力留给棋盘：一张可旋转缩放的 3D 棋盘、一台在本机运行的青岚 2.1 引擎，以及一位能在赛后用中文或 English 讲清关键失误的离线教练。':
    'Qinglan Chess has no social feed, quests or ads. It keeps attention on the board: a rotatable, zoomable 3D set, the Qinglan 2.1 engine running on this machine, and an offline coach that can explain the key mistakes after a game in Chinese or English.',
  '无论你是想轻松下一盘、认真冲击强度，还是想弄懂某一步为什么错，这里都尽量让过程安静、直接、可信。':
    'Whether you want a relaxed game, a real test of strength, or to understand why a move went wrong, the process stays quiet, direct and trustworthy.',
  '技术与实现': 'Technology & implementation',
  '独立实现的 C++17 UCI 引擎，搜索设计参考 Stockfish 13，使用官方 CC0 的 SFNNv1 网络。默认运行于本机，不依赖远程服务。':
    "An independently implemented C++17 UCI engine with a search design referencing Stockfish 13 and the official CC0 SFNNv1 network. It runs locally by default and needs no remote service.",
  '3D 棋盘': '3D board',
  'Three.js WebGL2 实时渲染：胡桃木棋盘、程序化 Staunton 棋子、可旋转与缩放视角，支持点击和拖拽走子。':
    'Real-time Three.js WebGL2 rendering: a walnut board, procedural Staunton pieces, rotatable and zoomable views, and click or drag moves.',
  '离线双语教练': 'Offline bilingual coach',
  '固定深度筛查 14 层、关键节点复核 18 层；由本地模板把引擎事实写成中文或 English 报告，不调用外部语言模型。':
    'Fixed-depth screening at 14 plies and key-position refinement at 18, with local templates turning engine facts into Chinese or English reports. No external language model is called.',
  '本地与隐私': 'Local & private',
  '对局、历史与设置保存在浏览器本地；除访问运行在 127.0.0.1 的本机服务外，不需要联网，也不上传对局。':
    'Games, history and settings stay in your browser. Apart from the local service on 127.0.0.1, no network is needed and no games are uploaded.',
  '许可与归属': 'Licences & attribution',
  '界面与测试依赖：Three.js（MIT）、chess.js（BSD-2-Clause）、python-chess（GPL-3.0+，仅教练模式使用，未内嵌）、playwright-core（Apache-2.0，仅测试）。':
    'Interface and test dependencies: Three.js (MIT), chess.js (BSD-2-Clause), python-chess (GPL-3.0+, coach mode only, not bundled), playwright-core (Apache-2.0, tests only).',
  '更多来源与许可细节见随项目附带的第三方声明文档。':
    'See the bundled third-party notices for further sources and licence details.',
  '一览': 'Overview',
  '引擎': 'Engine',
  '协议': 'Protocol',
  '棋盘': 'Board',
  '教练': 'Coach',
  '中文 / English': 'Chinese / English',
  '运行': 'Runtime',
  '本机 · 离线': 'Local · offline',
  '设计语言': 'Design language',
  'Porcelain × Forest：暖白纸感界面、墨绿强调色，让木纹棋盘成为唯一温暖的材质焦点。':
    'Porcelain × Forest: warm paper surfaces and a forest-green accent, letting the walnut board be the one warm material focus.',
  '本地国际象棋工作台': 'Local chess workspace',
  '© 2027 青岚棋局': '© 2027 Qinglan Chess',
  '青岚 2.1 · 本地运行 · 无需联网': 'Qinglan 2.1 · local · offline',

  // ---- Modals ------------------------------------------------------------
  '兵临底线': 'Pawn promotion',
  '选择升变棋子': 'Choose a promotion piece',
  '这枚兵可以升变为：': 'Promote this pawn to:',
  '后': 'Queen',
  '车': 'Rook',
  '象': 'Bishop',
  '马': 'Knight',
  '取消这一步': 'Cancel move',
  'GAME LIBRARY · 本地存档': 'GAME LIBRARY',
  '导入棋谱': 'Import game',
  '支持坐标记谱、O-O / O-O-O，或标准 PGN / SAN': 'Coordinate notation, O-O / O-O-O, or standard PGN / SAN',
  '收起': 'Hide',
  '导入并载入': 'Import & load',
  '清空全部': 'Clear all',
  '关闭': 'Close',
  'PGN · 棋谱': 'PGN · SCORE',
  '导出棋谱（PGN）': 'Export game (PGN)',
  '完整棋谱已经写入下面的文本框，可直接修改头信息。复制后粘贴到聊天或棋谱软件，也可以下载为 .pgn 文件。':
    'The complete game is in the box below. You can edit the headers, then copy it to chat or a chess program, or download a .pgn file.',
  '复制棋谱': 'Copy PGN',
  '下载 .pgn': 'Download .pgn',
  '青岚教练 · 离线分析': 'QINGLAN COACH · OFFLINE ANALYSIS',
  '下载 Markdown 报告': 'Download Markdown',
  '中文': 'Chinese',
  '报告语言': 'Report language',

  // ---- ARIA / tooltips / placeholders -----------------------------------
  '青岚棋局首页': 'Qinglan Chess home',
  '主导航': 'Main navigation',
  '界面语言': 'Language',
  '由本机青岚 2.1 UCI 引擎走子与评估': 'Moves and evaluation by the local Qinglan 2.1 UCI engine',
  '由本机青岚引擎走子与评估': 'Moves and evaluation by the local Qinglan engine',
  '产品特点': 'Product highlights',
  '青岚棋局 3D 棋盘与对弈工作台': 'Qinglan Chess 3D board and game workspace',
  './assets/hero-board.png': './assets/hero-board-en.png',
  '选择执子颜色': 'Choose your side',
  '选择对手强度': 'Choose opponent strength',
  '选择引擎版本': 'Choose engine version',
  '勾选时青岚走子、评估与提示都只用 1 个线程；取消勾选恢复原有的 4 个线程。':
    'When on, Qinglan uses 1 thread for moves, evaluation and hints; switch off to use 4 threads.',
  '3D 棋盘区域': '3D board area',
  '3D 国际象棋棋盘，可点击或拖拽棋子走子，拖动空白处旋转视角，滚轮缩放':
    '3D chess board. Click or drag pieces to move; drag empty space to rotate the view; scroll to zoom.',
  '拖动空白处可旋转，滚轮可缩放': 'Drag empty space to rotate; scroll to zoom',
  '关闭提示': 'Dismiss hint',
  '收起结果': 'Hide result',
  '悔棋：退回你上一次走子之前': 'Undo: return to before your last move',
  '请青岚为当前局面推荐一手': 'Ask Qinglan for a move in this position',
  '平滑切换到对面视角': 'Smoothly switch to the opposite view',
  '逐手回看当前对局': 'Step through the game',
  '复盘控制': 'Review controls',
  '回到开局': 'Go to start',
  '上一手': 'Previous move',
  '复盘点位': 'Review position',
  '下一手': 'Next move',
  '回到终局': 'Go to end',
  '生成本局的离线双语教练报告': 'Generate an offline bilingual coach report for this game',
  '对局信息': 'Game information',
  '青岚吃掉的棋子': 'Pieces Qinglan captured',
  '引擎评估': 'Engine evaluation',
  '评估条（白方视角）：等待评估': "Evaluation bar (White's view): waiting for evaluation",
  '引擎评估：等待评估': 'Engine evaluation: waiting for evaluation',
  '评估条（白方视角，数值来自青岚真实搜索）': "Evaluation bar (White's view; values from real Qinglan searches)",
  '评估条': 'Evaluation bar',
  '着法列表': 'Move list',
  '你': 'You',
  '你吃掉的棋子': 'Pieces you captured',
  '页脚导航': 'Footer navigation',
  '升变为后（快捷键 Q）': 'Promote to queen (shortcut Q)',
  '升变为车（快捷键 R）': 'Promote to rook (shortcut R)',
  '升变为象（快捷键 B）': 'Promote to bishop (shortcut B)',
  '升变为马（快捷键 N）': 'Promote to knight (shortcut N)',
  '可复制或编辑的 PGN 棋谱': 'Editable PGN score',
  '例如：1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O\n也支持：e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1':
    'For example: 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O\nAlso accepted: e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1',

  // ---- Dynamic: labels, status, evaluation ------------------------------
  '无效着法 {lan}': 'Invalid move {lan}',
  '本地{engine} · UCI 桥接': 'Local {engine} · UCI bridge',
  '由本机{engine} UCI 引擎走子与评估': 'Moves and evaluation by the local {engine} UCI engine',
  '满强度 · 每步 {time}': 'Full strength · {time} per move',
  '{label} · 深度 {depth}': '{label} · Depth {depth}',
  '{engine} · 每步 {time}': '{engine} · {time} per move',
  '你执{color}': 'You are {color}',
  '执{color}': '{color}',
  '{color} · 点击或拖拽走子': '{color} · click or drag to move',
  '执{color} · UCI 桥接': '{color} · UCI bridge',
  '{n} 线程': '{n} threads',
  '{n} 秒': '{n} s',
  '{seconds} 秒': '{seconds} s',
  '白方有杀棋': 'White has a forced mate',
  '黑方有杀棋': 'Black has a forced mate',
  '均势': 'Equal',
  '{side}稍优': '{side} slightly better',
  '{side}占优': '{side} is better',
  '{side}优势明显': '{side} is clearly better',
  '{side}胜势': '{side} is winning',
  '白方': 'White',
  '黑方': 'Black',
  '连接中': 'Connecting',
  '等待引擎': 'Waiting for the engine',
  '正在连接本机青岚引擎…': 'Connecting to the local Qinglan engine…',
  '引擎离线': 'Engine offline',
  '搜索中': 'Searching',
  '正在连接引擎': 'Connecting to the engine',
  '正在唤醒本机{engine}与 UCI 桥接…': 'Waking up local {engine} and the UCI bridge…',
  '连接引擎中': 'Connecting',
  '引擎未连接': 'Engine not connected',
  '青岚离线，暂时无法开始对弈；请点击「重新连接」。':
    'Qinglan is offline, so a game cannot start right now. Click “Reconnect”.',
  '复盘模式': 'Review mode',
  '第 {idx} / {total} 手 · {last} · 拖动滑杆或点击着法':
    'Move {idx} / {total} · {last} · drag the slider or click a move',
  '上一手 {san}': 'last move {san}',
  '开局': 'start position',
  '复盘中': 'Reviewing',
  '选择升变': 'Choose promotion',
  '兵已抵达 {to}，请选择升变棋子。': 'The pawn has reached {to}. Choose a promotion piece.',
  '等待升变选择': 'Promotion pending',
  '落子中': 'Moving',
  '抬起、移动、落下…': 'Lift, move, drop…',
  '青岚正在思考': 'Qinglan is thinking',
  '{threads} · {mode} · 请稍候': '{threads} · {mode} · please wait',
  '青岚思考中': 'Qinglan thinking',
  '青岚的回合': "Qinglan's turn",
  '等待引擎走子…': 'Waiting for the engine to move…',
  '青岚回合': "Qinglan's turn",
  '将军！你的王正被攻击，请先应将。': 'Check! Your king is under attack — answer the check first.',
  '已选{piece} {square} · 光点为合法落点': 'Selected {piece} on {square} · dots show legal moves',
  '你执{color} · 点击棋子或直接拖拽': 'You are {color} · click a piece or drag it',
  '退出复盘': 'Exit review',
  '还没有吃子': 'No captures yet',
  '{color}{piece}': '{color} {piece}',
  '共 {n} 手': '{n} plies',
  '第 {n} 回合 · {color} {san}（点击查看这一手）': 'Move {n} · {color} {san} (click to view)',
  '引擎推荐：{san}': 'Engine suggests: {san}',
  '{piece} {from} → {to}': '{piece} {from} → {to}',
  '王车易位': 'castling',
  '吃子': 'capture',
  '升变为{piece}': 'promote to {piece}',
  '已重新连接青岚引擎': 'Reconnected to the Qinglan engine.',
  '仍未能连接青岚，请检查引擎路径、Python 环境或服务器窗口。':
    'Still could not connect to Qinglan. Check the engine path, Python environment or server window.',
  '终局': 'Game over',
  '评估重试中…': 'Retrying evaluation…',
  '评估暂不可用': 'Evaluation unavailable',
  '青岚思考中…': 'Qinglan is thinking…',
  '引擎未连接 · 暂无走子数据': 'Engine offline · no move data',
  '本机桥接尚未就绪': 'The local bridge is not ready yet',
  '无法连接本机服务': 'Cannot reach the local service',
  '搜索深度 {depth}': 'Search depth {depth}',
  '{nodes} 个节点': '{nodes} nodes',
  '{nps} 节点/秒': '{nps} nodes/s',
  '引擎没有报告 NPS': 'Engine did not report NPS',
  '未报告': 'not reported',
  '走子搜索 · {threads} · 引擎用时 {seconds}': 'Move search · {threads} · engine time {seconds}',
  '满强度 · 每步上限 {time}': 'Full strength · {time} per move cap',
  '{label} · 按深度 {depth} 搜索': '{label} · depth-{depth} search',
  '最近一次{engine}走子搜索：{mode} · {threads} · 引擎用时 {seconds}':
    'Last {engine} move search: {mode} · {threads} · engine time {seconds}',
  '引擎评估：{label}': 'Engine evaluation: {label}',
  '评估条（白方视角）：{label}': "Evaluation bar (White's view): {label}",
  '引擎评估：{label}，{score}': 'Engine evaluation: {label}, {score}',
  '评估条（白方视角）：{label} · {score}': "Evaluation bar (White's view): {label} · {score}",

  // ---- Dynamic: results, reasons, toasts and moves ----------------------
  '青岚的王被将死': "Qinglan's king was checkmated",
  '你的王被将死': 'Your king was checkmated',
  '无子可动，逼和': 'No legal moves — stalemate',
  '子力不足，和棋': 'Insufficient material — draw',
  '三次重复局面，和棋': 'Threefold repetition — draw',
  '五十回合规则，和棋': 'Fifty-move rule — draw',
  '未完成对局': 'Unfinished game',
  '{outcome} · 你执{color}': '{outcome} · playing {color}',
  '{reason} · 共 {n} 手': '{reason} · {n} plies',
  '{title} · {outcome}': '{title} · {outcome}',
  '对局开始 · 你执{color}': 'Game started · you are {color}',
  '新局开始 · 你执{color}': 'New game · you are {color}',
  '已悔棋，退回你上一次走子之前。': 'Undone — back to before your last move.',
  '还没有可复盘的着法。': 'There are no moves to review yet.',
  '提示搜索没有成功，请稍后再试一次。': 'The hint search did not succeed. Please try again.',
  '这一步无法执行，棋盘已重新同步。': 'That move could not be played; the board has been resynchronised.',
  '引擎没有给出有效着法': 'the engine did not provide a valid move',
  '引擎返回了不合法的着法': 'the engine returned an illegal move',
  '引擎着法没有被棋盘接受': 'the board rejected the engine move',
  '引擎没有走子': 'the engine did not move',
  '没有收到引擎回复': 'no reply from the engine',
  '引擎没有返回着法': 'the engine returned no move',
  '青岚这一步没有顺利完成（{message}），正在重试…': 'Qinglan could not complete this move ({message}); retrying…',
  '青岚引擎暂时没有回应，请点击「重新连接」再试。':
    'Qinglan is not responding. Click “Reconnect” and try again.',
  '浏览器禁止写入本地存储，历史对局未能保存。':
    'The browser blocks local storage, so this game could not be saved.',
  '还没有可复盘的着法。': 'There are no moves to review yet.',
  '等这一步完成后再回看。': 'Wait for this move to finish before reviewing.',
  '白兵': 'White pawn',
  '黑兵': 'Black pawn',
  '{pawn}抵达 {to}，请选择升变棋子：': '{pawn} reaches {to} — choose a promotion piece:',
  '玩家': 'Player',
  '本机桥接尚未就绪': 'The local bridge is not ready yet',

  // ---- Dynamic: history / import / export --------------------------------
  '未知时间': 'Unknown time',
  '未完成': 'Open',
  '和': 'Draw',
  '胜': 'Win',
  '负': 'Loss',
  '还没有历史对局。下完一盘，或导入一段棋谱，就可以在这里回看。':
    'No saved games yet. Finish a game or import a PGN to review it here.',
  '{label} · {n} 手': '{label} · {n} plies',
  '每步 {time}': '{time} per move',
  '深度 {depth}': 'Depth {depth}',
  '导出': 'Export',
  '载入': 'Load',
  '删除': 'Delete',
  '把这盘棋谱以 PGN 文本打开，可复制或下载': 'Open this game as PGN text to copy or download',
  '请等落子动画结束后再载入。': 'Wait for the move animation to finish before loading.',
  '这条历史记录已经不存在。': 'This saved game no longer exists.',
  '这条记录无法载入：{message}': 'Could not load this game: {message}',
  '无法重放 {lan}': 'Could not replay {lan}',
  '请先粘贴或输入一段棋谱。': 'Paste or enter a game first.',
  '无法解析这段棋谱。支持坐标记谱（如 e2e4）、O-O / O-O-O 和标准 PGN / SAN。':
    'Could not parse this game. Coordinate notation (e.g. e2e4), O-O / O-O-O and standard PGN / SAN are supported.',
  '没有识别到任何走法。': 'No moves were recognised.',
  '请等落子动画结束后再导入。': 'Wait for the move animation to finish before importing.',
  '棋谱解析失败。': 'Could not parse the game.',
  '第 {n} 步的起点 {from} 没有棋子：{tok}': 'Move {n}: there is no piece on {from} ({tok})',
  '第 {n} 步无法识别：{tok}': 'Move {n} could not be recognised: {tok}',
  '第 {n} 步无法走：{tok}': 'Move {n} is not legal: {tok}',
  '棋谱已导入，正在复盘。返回对局即可继续。':
    'Game imported and opened in review. Go back to the game to continue.',
  '当前还没有可导出的棋谱，先走几步或选择一盘历史对局吧。':
    'There is no game to export yet — make a few moves or pick a saved game.',
  '已生成完整棋谱，可以直接复制，或修改头信息后下载。':
    'The complete PGN is ready. Copy it, or edit the headers before downloading.',
  '当前还没有可导出的棋谱，先走几步吧。': 'There is no game to export yet — make a few moves first.',
  '棋谱导出失败：{message}': 'Could not export the PGN: {message}',
  '这条记录暂时无法导出。': 'This game cannot be exported right now.',
  '已复制到剪贴板，可以直接粘贴了。': 'Copied to the clipboard — ready to paste.',
  '浏览器不允许自动复制；棋谱已经全选，请按 Ctrl+C 复制。':
    'The browser blocked automatic copying; the PGN is selected, press Ctrl+C to copy.',
  '已开始下载 {filename}': 'Download started: {filename}',
  '棋谱已手动修改，复制或下载会使用上面的文本。':
    'The PGN has been edited; copy or download will use the text above.',
  '确定清空全部历史对局？此操作无法撤销。': 'Clear all saved games? This cannot be undone.',
  '历史对局已清空。': 'Game history cleared.',

  // ---- Dynamic: routing, errors and PGN metadata -------------------------
  '青岚棋局 · 本地国际象棋工作台': 'Qinglan Chess · Local Chess Workspace',
  '开始对弈 · 青岚棋局': 'New game · Qinglan Chess',
  '对弈 · 青岚棋局': 'Play · Qinglan Chess',
  '关于青岚棋局 · 青岚棋局': 'About Qinglan Chess',
  '无法启用 3D': 'Unable to enable 3D',
  '请开启浏览器硬件加速或换用最新版 Chrome / Edge。':
    'Enable browser hardware acceleration or use the latest Chrome / Edge.',
  'WebGL2 不可用': 'WebGL2 unavailable',
  '不可用': 'Unavailable',
  '页面启动失败': 'Page failed to start',
  '请刷新重试；若问题持续，请查看服务器窗口中的日志。':
    'Please reload and try again; if the problem continues, check the log in the server window.',
  '青岚棋局 · 导入棋谱': 'Qinglan Chess · Imported game',
  '青岚棋局 · 3D 国际象棋': 'Qinglan Chess · 3D Chess',
  '本地导入': 'Local import',
  '本地对局 · 127.0.0.1:8140': 'Local game · 127.0.0.1:8140',
};

// Whole-block HTML for the two about-page licence entries that contain inline
// links / code. Everything else is plain text and uses data-i18n.
export const EN_HTML = {
  'about.license.1':
    'Qinglan engine: MIT License; source at <a href="https://github.com/qiuyue993/Qinglan" target="_blank" rel="noopener noreferrer">github.com/qiuyue993/Qinglan</a>.',
  'about.license.2':
    'Default evaluation network: the official Stockfish SF13 <code>nn-62ef826d1a6d.nnue</code>, CC0 — not a self-trained network.',
};

export const ZH_HTML = {
  'about.license.1':
    '青岚引擎本体：MIT License，源码见 <a href="https://github.com/qiuyue993/Qinglan" target="_blank" rel="noopener noreferrer">github.com/qiuyue993/Qinglan</a>。',
  'about.license.2':
    '默认评估网络：Official Stockfish SF13 的 <code>nn-62ef826d1a6d.nnue</code>，CC0；不是自训网络。',
};

export function interpolate(template, vars) {
  if (!vars) return template;
  return String(template).replace(/\{(\w+)\}/g, (whole, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
  ));
}

export function translate(lang, key, vars) {
  const template = lang === 'en' && Object.prototype.hasOwnProperty.call(EN, key) ? EN[key] : key;
  return interpolate(template, vars);
}

export function applyStaticLanguage(lang) {
  const en = lang === 'en';
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    el.textContent = en && Object.prototype.hasOwnProperty.call(EN, key) ? EN[key] : key;
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    const key = el.getAttribute('data-i18n-html');
    const html = en ? (EN_HTML[key] || ZH_HTML[key] || '') : (ZH_HTML[key] || '');
    if (html) el.innerHTML = html;
  }
  for (const attr of ['title', 'aria-label', 'placeholder', 'alt', 'src']) {
    const marker = `data-i18n-${attr}`;
    for (const el of document.querySelectorAll(`[${marker}]`)) {
      const key = el.getAttribute(marker);
      el.setAttribute(attr, en && Object.prototype.hasOwnProperty.call(EN, key) ? EN[key] : key);
    }
  }
  document.documentElement.lang = en ? 'en' : 'zh-CN';
}
