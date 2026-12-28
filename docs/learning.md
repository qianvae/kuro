# 跟着大壮读源码

先从一个问题开始。**在小窝输入「半小时后提醒我喝水」，关掉小窝，半小时后桌面上的大壮为什么还能抬爪提醒？**

答案分成三段。React 负责把输入变成动作，Electron 主进程保存任务并检查到期时间，桌宠窗口拿到新状态后驱动 Three.js。下面可以先跑一个不需要打开应用的小实验，再沿着真实代码把三段串起来。

## 先决定数据放在哪里

| 数据 | 谁负责更新 | 设计理由 |
| --- | --- | --- |
| 任务、已读记录、提醒开关 | Electron 主进程通过 `update` 更新并写入磁盘 | 两个窗口都能修改，集中处理可以避免一个窗口用旧数据覆盖另一个窗口的操作。 |
| 玩球的开始时间 | 主进程广播给两个窗口，`snapshot` 在写盘前去掉它 | 两边都需要知道球飞到了哪里，重启后这次游戏就结束了。 |
| 输入框草稿、收件箱筛选条件 | 对应的 React 组件用 `useState` 管理 | 只影响当前页面，打字时无需跨进程通信。 |
| 耳朵角度、毛发顶点 | Three.js 场景中的对象 | 每帧直接更新运动部件，几何数据可以反复利用，React 只需要告诉它当前该做什么动作。 |

读到一个新变量时，可以先问自己三个问题。哪个窗口要用它？退出后还要保留吗？它多久变化一次？

## 第一课　在终端里快进半小时

在项目根目录运行这段命令。它只创建内存里的测试状态，不会改动你的任务或真的播放铃声。

```sh
node --input-type=module <<'JS'
import { parseTask } from './src/taskText.mjs'
import { initial, update, newCue } from './desktop/state.mjs'

const typed = new Date(2026, 11, 16, 8, 0).getTime()
const parsed = parseTask('半小时后提醒我喝水', typed)
const saved = typed + 5 * 60_000
const due = saved + parsed.delay
const action = { type: 'add', id: 'demo', value: { title: parsed.title, due } }

const pending = update(initial(), action, saved)
const before = update(pending, { type: 'tick' }, due - 1)
const ringing = update(before, { type: 'tick' }, due)
const later = update(ringing, { type: 'snooze', id: 'demo' }, due)
console.log(parsed.title, parsed.delay)
console.log(before === pending, ringing.alerts.length, newCue(before, ringing))
console.log(later.alerts.length, later.tasks[0].due - due, later.tasks[0].fired)
JS
```

| 预计输出 | 可以从中读出什么 |
| --- | --- |
| `喝水 1800000` | 解析器拆出了标题和毫秒间隔。08:00 输入、08:05 保存，最终在 08:35 到期。 |
| `true 1 task` | 提前 1 毫秒检查时返回旧对象。到期时新增一条气泡，提示音类型为任务。 |
| `0 600000 false` | 推迟后旧气泡消失，到期时间延后 10 分钟，并且允许再次触发。 |

试着把第二个 `tick` 和紧接着的 `snooze` 的时间都改为 `due + 3_600_000`，模拟电脑在到期一小时后才唤醒。第二行仍然会输出 `true 1 task`，第三行的时间差会变成 `4200000`。这是因为推迟十分钟从点击时开始算。还可以对照 [状态测试](../tests/state.test.mjs) 里的「推迟十分钟后重新弹出」，看看怎样把这个观察写成断言。

## 第二课　跟踪一次真实的任务提交

```mermaid
sequenceDiagram
    participant UI as 小窝 React
    participant Bridge as preload 桥接
    participant Main as Electron 主进程
    participant Rules as 状态规则
    participant Pet as 桌宠 React
    UI->>Bridge: window.kuro.action({ type, id, value })
    Bridge->>Main: IPC action
    Main->>Rules: update(state, action, now)
    Rules-->>Main: 返回新状态
    Main->>Main: 保存 snapshot
    Main-->>UI: 广播 state
    Main-->>Pet: 广播 state
    Note over Main,Rules: 定时检查或 Mac 唤醒时发现到期
    Main->>Rules: update(state, tick, now)
    Rules-->>Main: 标记 fired 并加入 alerts
    Main->>Main: 保存 snapshot
    Main-->>UI: 新状态触发提示音
    Main-->>Pet: 新状态触发气泡和动作
```

IPC 是进程间通信。小窝和透明桌宠加载同一个前端入口，各有独立的内存。主进程把一份状态发给两个窗口，让两个窗口对任务是否完成有相同的判断。

按下表顺序在编辑器里搜索函数名。先读每个函数的输入、返回值和它调用的下一站，第二遍再展开内部实现。

| 顺序 | 在哪里找 | 阅读重点 |
| --- | --- | --- |
| 1 | [main.tsx](../src/main.tsx) 的 `TaskEditor` | `change` 做识别，`submit` 决定最终的提醒时间。手动清空时间和从未干预有不同含义。 |
| 2 | [taskText.mjs](../src/taskText.mjs) 的 `parseTask` | 先提取日期，再遮住日期识别时刻。观察「周五9点」里的“五”为什么不会和 9 拼在一起。 |
| 3 | [store.ts](../src/store.ts) 的 `send` | 把界面意图收成 `{ type, id, value }`。桌面版发给主进程，网页预览可以直接执行规则。 |
| 4 | [preload.cjs](../desktop/preload.cjs) 的 `action` | `window.kuro` 的实际实现。把频道名 `action` 带到主进程里搜索。 |
| 5 | [main.cjs](../desktop/main.cjs) 的 `commit` | 先调用规则函数，再根据引用是否变化决定保存和广播。这里的 `commit` 指应用状态更新。 |
| 6 | [state.mjs](../desktop/state.mjs) 的 `update` | 对照 `add`、`editTask`、`tick`、`snooze`、`done` 五个分支，看任务和气泡怎样同步变化。 |
| 7 | [store.ts](../src/store.ts) 的 `receive` 与 `useKuro` | 收到快照后比较前后变化，再通知 React。普通组件无需自己建立 IPC 监听。 |
| 8 | [main.tsx](../src/main.tsx) 的 `Alert` 和 `usePose` | 前者显示队首提醒，后者根据新出现的任务提醒或完成状态选择抬爪、庆祝。 |

### 读懂三个容易混淆的字段

| 字段 | 回答的问题 | 例子 |
| --- | --- | --- |
| `task.done` | 事情做完了吗 | 点击「已完成」后变为真 |
| `task.fired` | 这次到期检查可以跳过吗 | 已投递或已完成时为真，推迟后恢复为假 |
| `state.alerts` | 现在还有哪些提醒在等用户处理 | 关掉气泡会移除队列项，任务仍可保持未完成 |

每次检查比较 `due <= now`。即使某一秒没有执行回调，后续检查仍能找到未投递的到期任务。关闭小窝通常只是隐藏窗口，主进程还在运行。真正退出后要等重新启动才能补查。

### 只改标题时为什么省略提醒时间

从 [TaskList](../src/main.tsx) 点一条任务，`Panel` 记住任务 ID，再从每次广播的快照中找到这条任务。`TaskEditor` 把标题输入和手动选择的时间保存在本地。按 Esc 关闭对话框时，草稿随组件一起销毁。

设想你在小窝改标题时，大壮恰好弹出提醒，你点击了「10 分钟后」。这时桌宠已改变了主进程中的到期时间。如果把打开表单时的整条任务写回去，就会覆盖刚刚的推迟操作。为此，`editTask` 根据提交内容做三种处理。

| 提交内容 | [update](../desktop/state.mjs) 的处理 |
| --- | --- |
| 只有 `title` | 保留主进程最新的提醒时间和已触发标记。若气泡还在队列里，同步更新文字。 |
| `title` 和 `due: 0` | 取消提醒并清掉对应气泡，任务仍在清单中。 |
| `title` 和新的未来时间戳 | 撤掉旧气泡，未完成任务等待新时间到达，已完成任务保持完成。 |

运行 `npm run build` 后运行 `node tests/tasks-desktop.mjs`。这个[双窗口测试](../tests/tasks-desktop.mjs)会在临时档案里模拟上述推迟操作，并在重启后检查任务 ID、内容、时间和完成状态。

### 同一条任务为什么只响一次

[状态规则](../desktop/state.mjs) 中的 `newCue` 比较两份快照。只有新增的提醒才需要声音，修改音量、调整桌宠大小等操作即使也广播状态，也不会重新响铃。[store.ts](../src/store.ts) 用 `!floating` 让小窝一侧负责声音。

继续跟到 [tones.mjs](../src/tones.mjs) 和 [chime.ts](../src/chime.ts)。前者把音高、时间和振幅变成采样数组，后者创建音频上下文、调节增益并播放。把声音规则、波形生成和设备播放分开后，可以在没有扬声器的测试环境里验证前两层。

**为什么还需要一个定时器？** 播放期间 `playing` 会拦住重叠的声音。如果设备没有完成启动，或音频时钟停住，浏览器可能一直不发结束事件。这里用页面计时器独立计时，超过音频时长加两秒后进入 `finally` 释放资源。下一条提醒可以重新尝试，已经超时的那条不会补播。可在 [桌面测试](../tests/desktop.mjs) 中搜索 `stalled` 查看两种故障的模拟方法。

## 第三课　看一封信怎样走到狗嘴里

1. 外部定时任务生成报告。[deliver.mjs](../deliver.mjs) 接受 `history` 和 `send`，检查历史日期和资讯事件标识。
2. [inbox.mjs](../desktop/inbox.mjs) 校验格式，先完整写入临时文件，才创建正式文件名。两次同日同类投递争用一个文件名时，已有报告受到保护。
3. [主进程](../desktop/main.cjs) 的 `refreshInbox` 把文件整理成摘要列表。列表含日期、种类、条数等，正文等用户点开后再读。
4. [Inbox.tsx](../src/Inbox.tsx) 的 `useDelivery` 从未读信中选出待展示的 `next`。当没有高优先级气泡，且大壮空闲时，`active` 决定叼哪种道具。
5. [Floating](../src/main.tsx) 把姿势传给 [Puppy](../src/Puppy.tsx)。[shiba.ts](../src/shiba.ts) 计算小跑和收舌动作，[post.ts](../src/post.ts) 控制挂在头上的信封或报纸。
6. 点击大壮后，`api.page('inbox', id)` 让主进程打开小窝。小窝的 `onPage` 成功读到报告后才发送 `readMail`。两个窗口收到广播，最后一封信被读完时项圈红点消失。

**观察一次「稍后看」。** 道具约 15 秒后会收起，气泡还能点。「稍后看」把 ID 放进当前窗口的 `deferred`，既保留未读，也允许轮到下一封。星标保存在 `starredMail`，与阅读进度独立。想单看动画，可以右键桌宠选「试试送信」，这个入口绕过真实文件投递。

## 第四课　看懂一帧动画

先看 [Puppy.tsx](../src/Puppy.tsx) 里的 `draw`。它读取姿势和时间，调用 `makeShiba` 返回的 `animate` 更新模型，再让渲染器画一帧，最后通过 `touches.project` 更新各部位的屏幕位置。React 在用户操作或数据变化时更新组件，连续运动用 `ref` 和 Three.js 对象承接。

```text
scene 场景
├─ dog 整只狗的位移和转身
│  ├─ head 头部
│  │  ├─ 耳朵、眼睛、口鼻、头饰
│  │  └─ bite 咬合点 → 信封、报纸
│  └─ body 躯干
│     ├─ chest 胸部 → 衣身、项圈、tag 吊牌 → dot 红点
│     ├─ arm 前腿 → 袖子、前爪
│     └─ 后腿、尾巴
└─ 球和地面阴影
```

想改变信件大小，搜 [post.ts](../src/post.ts) 里的 `bite.scale`。想调整叼信的位置，搜 `bite.position`。咬合点属于头部，所以转头时整个子树会一起动。地面阴影属于场景，因此狗跳起来时，阴影仍留在脚下。

| 学习方向 | 文件与入口 | 值得观察的设计 |
| --- | --- | --- |
| 形体与动作 | [shiba.ts](../src/shiba.ts) 的 `makeShiba` | 初始化一次骨架，后续每帧更新角度。抬爪和着地使用不同的肩高计算。 |
| 皮毛 | [coat.ts](../src/coat.ts) 的 `coat` | 用三个回调分别描述表面、毛色、毛流。按变形后的三角形面积分配毛根。 |
| 眼睛 | [shiba.ts](../src/shiba.ts) 的 `addEye` | `d` 表示顶点离虹膜中心的距离。`sclera` 控制眼角露出的眼白，调高距离阈值会让白边变窄。 |
| 口鼻 | [shiba.ts](../src/shiba.ts) 的 `muzzle` | `smile` 确定上唇，`fraction` 控制上下唇的距离。叼信时 `moveJaw` 混合到闭嘴形状，同时收起舌头。鼻孔靠压低顶点的 Z 坐标形成，重算法线后转头就能看到高光移动。 |
| 交互反馈 | [motion.mjs](../src/motion.mjs) 的 `strokes`、`suspension` | 前者记住换向次数，后者记住角度和角速度。通过闭包，让每只狗的运动历史彼此独立。 |
| 玩球 | [ball.ts](../src/ball.ts) 的 `trajectory` | 一份轨迹同时给球、眼睛和前爪提供时序。两边窗口用同一次玩球的起始时间算进度。 |

**注意单位。** 任务的 `due` 和跨窗口玩球的 `since` 是毫秒时间戳。指针事件的 `timeStamp` 和帧循环的 `performance.now()` 是页面内的毫秒计时。传给模型的 `t`、`elapsed`、`dt` 则以秒为单位。调动画前先确认单位和计时起点。

### 为什么投屏结束后能记住手动隐藏

1. [陪伴设置](../src/main.tsx) 通过 `send` 提交两个独立偏好。[状态模块](../desktop/state.mjs) 只接收布尔值。旧存档缺少这些字段时，默认允许全屏显示，关闭镜像检测。
2. [主进程](../desktop/main.cjs) 的 `applyFullScreen` 只设置透明窗口能否出现在其他应用的全屏空间。真正显示或隐藏由 `syncPet` 统一处理，条件是用户打开了「显示桌宠」且当前无需避开投屏。
3. [镜像检测](../desktop/display.mjs) 查询每块屏幕的镜像组标志。屏幕变化和唤醒会触发检查，250 毫秒内的连续事件合成一次查询。每 15 秒补查一次。对照 `generation` 看一次旧查询在开关关闭后才返回时，为什么不能把桌宠重新藏起来。
4. 主进程只把 `mirrorStatus` 和 `mirrorHidden` 放进运行时快照。投屏中到期的任务照常入队，[提示音判断](../desktop/state.mjs) 跳过本次声音。退出镜像时，新旧快照都有同一条提醒，所以不会重复播放。

用 `node --test tests/display.test.mjs` 验证乱序返回与计时边界。在 Mac 上运行 `npm run build` 和 `node tests/display-desktop.mjs`，[桌面测试](../tests/display-desktop.mjs) 会先读取真实镜像状态，再在临时应用进程里模拟切换，不改系统显示设置。

在 Apple 芯片 Mac 上打包后，在项目根目录运行 `node tests/fullscreen-desktop.mjs "$PWD/release/Kuro-darwin-arm64/Kuro.app/Contents/MacOS/Kuro"` 可单独验证全屏。这个[跨应用测试](../tests/fullscreen-desktop.mjs) 会短暂打开另一个全屏窗口，按开、关、再开的顺序比较 macOS 窗口列表里的前后次序。仅检查 Electron 的 `isVisible()` 无法判断窗口是否在当前空间。

### 看一眼、转头和小睡分别由谁控制

1. **跟随鼠标。** [Puppy.tsx](../src/Puppy.tsx) 将本地指针或桌宠收到的 `gaze` 转成方向。停止移动 1.25 秒后，`interest` 开始下降，到 2 秒时归零。[motion.mjs](../src/motion.mjs) 的 `gazeMotion` 用较快的速度更新眼睛，再让脖子跟随平滑后的方向。玩球时目标会切到小球。每帧按秒推进，降低帧率时也能保持先后顺序。
2. **随机动作。** 每个画布有自己的 `idleClock`。空闲约 9 秒后，从剩余动作里抽一个，抽完一轮重新填充，避开刚做过的动作。计时器把动作名、方向和经过的秒数交给 [shiba.ts](../src/shiba.ts) 的 `animate`。搜 `shiver` 可以看到胸口与耳朵的摆动如何落后于头部。交互和隐藏窗口会打断当前动作。
3. **判断是否入睡。** [主进程](../desktop/main.cjs) 的 `checkNap` 每秒读取系统闲置秒数，交给 [napPhase](../desktop/state.mjs) 与设置的分钟数比较。以默认值为例，292 秒进入 `drowsy`，300 秒进入 `sleep`。阶段变化才触发额外广播，设置中的 `napMinutes` 会持久化，运行时的 `naturalRest` 只加入窗口快照。
4. **区分两种睡觉。** `naturalRest()` 遇到手动活动、安静陪伴、提醒或 Codex 工作会让位。`Puppy` 只在姿势为空闲时显示自然小睡。这样键盘输入可以结束自动小睡，同时手动的 `activity` 仍由用户控制。查看 `drowsy` 和 `rest` 的交接，注意眼睛要保持闭合直到下巴落向前爪。

运行 `node --test tests/motion.test.mjs tests/state.test.mjs` 可比较不同帧率和闲置时间边界。在 Mac 上运行 `npm run build` 和 `node tests/companion-desktop.mjs`，这个[双窗口测试](../tests/companion-desktop.mjs)在临时进程中模拟闲置秒数，输出打哈欠、困倦、睡着和醒来的截图。

### 为什么尾尖会晚一点跟上

在 [shiba.ts](../src/shiba.ts) 搜索 `addTail`。样条曲线确定了尾巴的形状，`coat` 用同一份材质包住皮肤和毛发。读 [coat.ts](../src/coat.ts) 时注意区分两个阶段。

1. 建模时根据 `layer` 计算 `outer`，让一部分毛更长、更细、毛尖更亮。调整这一比例无需增加毛根数量。
2. 动画时 `animate` 更新尾根旋转，同时把延后 0.84 弧度的摆动和当前摆动的差值乘上振幅，写入 `curl.value`。这是一个由 CPU 传给 GPU 的共享数值。顶点着色器里的 `bend` 让尾根保持原位、上半圈产生弯曲，皮肤和毛发一起移动。

试着把 `wag - 0.84` 改成 `wag` 再点击尾巴。两个正弦值相减为零，仍能看到尾根摆动，卷起的部分会跟着整条尾巴一起转。改回原值后，再看看换向的一瞬间。

### 从 Mac 日历到桌宠气泡

1. 在 [设置](../src/main.tsx) 搜索 `calendarEnabled`。[主进程](../desktop/main.cjs) 只在用户主动开启时传入 `--request`，这个命令只返回授权状态。主进程确认同步仍开启后，再单独用 `--read` 读取日程。定时刷新和唤醒时只调用后者。
2. [编译脚本](../desktop/build-calendar.mjs) 把 [Swift 查询工具](../native/Calendar.swift) 和[权限说明](../native/Calendar.plist) 编译成本地程序。[打包脚本](../desktop/package.mjs) 把它放在应用 Resources 目录。Swift 使用 EventKit 取当天事件，排除已取消和本人拒绝的邀请。午夜前还多取未来十分钟，便于提前提醒。
3. [日程模块](../desktop/calendar.mjs) 在休眠时清空旧气泡和事件，唤醒后等新结果再判断。关闭开关会通过 `AbortController` 终止子进程。即使结果已在回调队列里，`pending !== controller` 也能挡住旧结果。试着跟踪关掉后立刻重新开启的两次调用。
4. [简报](../src/Briefing.tsx) 读取小窝专属的 `agenda`。主进程调用 [orderedAlerts](../desktop/state.mjs) 临时合并会议、任务和生活提醒。重新排序不改变存档。比如喝水排在队首时收到会议提醒，优先展示会议，点「知道了」后继续显示喝水。
5. `check` 把十分钟内的会议按开始时间放入 `due`。刷新期间只允许旧项退出，拿到新结果再加入下一批。气泡列出其他会议的时间和标题，确认与推迟只处理首条。两个窗口都隐藏时，[主进程](../desktop/main.cjs) 的 `notifyMeeting` 发送不含标题的系统通知。主进程在 `broadcast` 单独比较通知里的场次与最早时间。会议取消时静默替换旧摘要，全部结束后撤回通知。
6. 窗口用 `token` 识别一次点击，主进程用事件标识与开始时间识别同一场会议。广播前 `takeCue` 只对首次显示的会议返回真，主进程才递增 `calendarCue`。窗口里 [newCue](../desktop/state.mjs) 比较前后序号，只有小窝播放提示音。主动推迟会移除本场的响铃记录。
7. `readMorning` 在投递时段主动打开简报时记录当天已读，`closeMorning` 只负责收起气泡。[晨报规则](../desktop/briefing.mjs) 在日历加载或气泡被占用时暂缓投递。已显示 20 秒的晨报遇到会议时，`pauseMorning` 把剩余的 70000 毫秒存进 `morningRemaining`。气泡空出来后，`resumeMorning` 再计算截止时间，保留原来的投递日期，避免重复响铃。

运行 `node --test tests/calendar.test.mjs tests/briefing.test.mjs` 可验证提醒顺序、终止进程、唤醒、延后与晨报计时。构建后运行 `node tests/calendar-desktop.mjs`，这个[桌面测试](../tests/calendar-desktop.mjs) 用临时存档和模拟日程检查双窗口行为。运行 `release/KuroCalendar --status` 只查看权限状态，不读取日程。

### 日期、天气和节日怎样决定今天穿哪件

1. [Puppy.tsx](../src/Puppy.tsx) 在可见的每一帧读取本地日期。[wardrobe.ts](../src/wardrobe.ts) 的 `outfitFor` 用 `getDay()` 查表，周日是下标 0，周一是 1。先读 [life.mjs](../desktop/life.mjs) 的 `occasion`，按生日、节日、天气、星期依次选择。农历转换只在换日时执行一次。[主进程](../desktop/main.cjs) 的 `checkForecast` 复用晨报缓存，把 `outfitForecast` 同步给两个窗口。预报不会进入存档。
2. `week` 里的每一套衣服都是固定对象。`wardrobe` 返回的 `dress` 记住上次的对象，同款直接返回。这样，唤醒后可以一次跳过好几天，平时也无需为每一帧重画布料。
3. `fabric` 画一小块纹样，`garment` 把一列半径和高度围绕竖轴旋转成衣片，再用 UV 坐标重复铺上纹样。试着改一下条纹的宽度，观察衣身和两只袖子的变化。
4. 衣片分别挂在胸部和两条前腿下。抬爪时，袖子会跟着肩膀转动。换装时只移走衣片和头饰，用 [mesh.ts](../src/mesh.ts) 的 `disposeMeshes` 释放旧的几何体、贴图和材质。原有骨架、爪印吊牌和未读红点都保留。

先运行 `npm run build`，再运行 `node tests/outfit-desktop.mjs`。[这个测试](../tests/outfit-desktop.mjs) 用临时时钟和模拟预报检查七天轮换、节日、生日与天气搭配。运行 `node --test tests/life.test.mjs` 可单独验证温度边界和农历日期。终端最后会输出临时目录，里面的图片 0 到 6 依次对应周一到周日。

## 第五课　点一下左爪，为什么能握手

从一次鼠标点击出发，分别跟踪画面上的位置、手势和动作。

1. **找到爪子。** [shiba.ts](../src/shiba.ts) 创建前爪 `foot` 时，把它挂在肩膀 `arm` 下。狗的身体一动，爪子在画面上的位置也会变。[touch.ts](../src/touch.ts) 的 `touchMap` 保存每个点击区域相对于关节的位置。每帧绘制后，用 `node.matrixWorld` 算出世界坐标，再用 `project(camera)` 得到相机里的位置。每个区域只需要投影一个点。
2. **对齐坐标。** [Puppy.tsx](../src/Puppy.tsx) 的 `pickPart` 把鼠标位置换成画布比例。假设画布宽高都是 200，按下的位置离左边 80、离顶部 176，那么 `x = 80 / 200 - 0.5 = -0.1`，`y = 176 / 200 = 0.88`。把它和各个椭圆的中心比较，横纵距离分别除以对应半径，平方和不超过 1 就算点中了。鼻子和头部重叠时，排在前面的鼻子优先。
3. **区分点击和拖动。** 两个窗口的 `movedBeyondTap` 都以 3 个屏幕逻辑像素为界。超过阈值后，即使移回原点也算拖动。小窝会取消点击，桌宠则跟着鼠标移动。[main.tsx](../src/main.tsx) 的 `Floating` 在按下时记住部位和信件 ID。松手时 `end` 会对比当前的信件 ID。期间如果刚好来了新信，原来的点击就失效，新信仍是未读。正常单击交给 `usePose.touch` 判断是否需要叫醒或重新抛球。普通坐姿下，左爪会选中 `paw-left`。连续点击同一部位时，`replay` 让动作从头计时。
4. **让一只爪子抬起来。** [motion.mjs](../src/motion.mjs) 的 `touchMotion` 用负数表示左侧，正数表示右侧。播放到 0.6 秒，左爪的权重是 -1。[shiba.ts](../src/shiba.ts) 对左右两侧分别计算 `Math.max(0, s * touch.paw)`，左侧得到 1，右侧得到 0。于是左肩和腕部转动，右爪仍贴地。动画快结束时权重回到 0，原来的坐姿自然恢复。

试着在项目根目录运行下面的命令，观察抬爪、停留和落地的过程。

```sh
node --input-type=module -e "import { touchMotion } from './src/motion.mjs'; for (const t of [0, 0.2, 0.6, 1.6, 2]) console.log(t, touchMotion('paw-left', t).paw)"
```

想改握爪时长，记得同步检查两处。`reactions` 控制 React 何时结束动作，单位是毫秒。`touchMotion` 控制抬爪和落地的节奏，单位是秒。可以用 [动作单测](../tests/motion.test.mjs) 检查权重，再看 [桌面点击测试](../tests/touch-desktop.mjs) 怎样用同一组比例点击两种尺寸的画布。

## 第六课　自己添加一条生活提醒

试着添加「放松一下肩颈」，间隔选 37 分钟。这个例子用到了三个不同的值。

| 字段 | 例子 | 为什么要保存 |
| --- | --- | --- |
| `minutes` | 37 | 用户选的周期。关闭后保留，方便下次启用。 |
| `next` | 当前时间戳加 37 × 60000 | 下一次触发的绝对时间。0 表示关闭。重启后可以直接判断是否到期。 |
| `custom` | true | 标记允许改名、删除的自定义项。旧存档没有这个字段，原有三条提醒仍能使用。 |

1. 在 [ReminderEditor.tsx](../src/ReminderEditor.tsx) 的 `submit` 中看表单怎样发送 `addReminder`。输入过程保留在组件中，按 Escape 不会影响计时。
2. 在 [state.mjs](../desktop/state.mjs) 中对照 `addReminder`、`editReminder` 和 `reminder`。前两个负责自定义项的创建与编辑，最后一个负责所有提醒的快速调节和开关。每条提醒有独立 ID，所以改名字时仍能找到同一个气泡。
3. [main.tsx](../src/main.tsx) 的 `Reminders` 会把 37 加入这条提醒的下拉菜单。图标按 ID 查找，新建项排到第一行也不会改变喝水提醒的图标。
4. 主进程原有的 `tick` 检查所有启用的提醒。一次检查结束后，下一次时间按检查时刻和周期计算。点击「10 分钟后」只临时改变 `next`，之后仍按 37 分钟循环。删除时要同时清理 `reminders` 和 `alerts`。

可以运行 `node --test tests/state.test.mjs` 看模拟时间的测试。想跟着两个窗口走一遍，先运行 `npm run build`，再运行 [桌面测试](../tests/reminders-desktop.mjs) `node tests/reminders-desktop.mjs`。它会在独立的临时档案里启动两次大壮，验证重启后仍按原定时间提醒。

## 第七课　一次 Git 提交怎样让大壮转圈

先看 [Developer.tsx](../src/Developer.tsx)。打开「开发者模式」并添加项目后，项目目录会存进本地设置，提交标题和分支信息只留在当前页面。两类数据的生命周期不同，因此分开传递。

1. **选目录。** 小窝通过 [preload.cjs](../desktop/preload.cjs) 的 `project` 请求 [主进程](../desktop/main.cjs) 弹出目录选择器。`projectRoot` 将符号链接解析成真实路径，防止同一项目重复出现。主进程只接受小窝发起的请求，后续查询必须命中项目列表。
2. **读状态。** 在 [developer.mjs](../desktop/developer.mjs) 找到 `inspectProject`。页面可见时每隔 15 秒读取一次 Git 状态。用 `-z` 让 Git 用空字符分隔记录，文件名里即使有换行也能正确计数。遇到重命名需要多跳过一个旧文件名。提交时间从秒换算成毫秒后再交给 JavaScript 日期对象。
3. **识别新提交。** `projectMonitor` 通过 `git rev-parse --git-path logs/HEAD` 找到当前工作树的操作日志，每隔约 3 秒比较文件元数据。第一次只记录基线。之后发现变化，读取最后一条操作，比较提交号和操作类型。切分支也会改变 HEAD，但不属于 commit。移除项目后，即使旧查询才返回，也不能再发庆祝信号。
4. **播放动作。** 主进程把项目刷新信号交给小窝，只在允许庆祝时向桌宠发送不带数据的 `gitCommit`。在 [Floating](../src/main.tsx) 里查找 `canCelebrate`。忙时取消订阅，空闲后重新订阅。[shiba.ts](../src/shiba.ts) 复用转圈动作，[Puppy.tsx](../src/Puppy.tsx) 负责头顶的星星。

运行 `node --test tests/developer.test.mjs`，可以观察临时仓库从空分支到首次提交、切换分支、修订提交的过程。再运行 `npm run build` 和 `node tests/developer-desktop.mjs`，[桌面测试](../tests/developer-desktop.mjs) 会用临时目录替代手动选择，验证开关、提交动画、安静模式和移除操作。

## 第八课　从 Codex 结束回复到大壮抬爪

先打开[联动界面](../src/Codex.tsx)，找到 `CodexLink` 和 `CodexTip`。前者在小窝里负责连接设置，后者在桌宠窗口里显示一条临时提醒。两个组件通过[预加载脚本](../desktop/preload.cjs)与主进程通信，页面不能传入任意命令或脚本路径。

1. **安装。** 在 [codex.mjs](../desktop/codex.mjs) 中读 `codexSetup`。主进程把打包的 Python 脚本复制到用户数据目录。文件名含内容指纹，脚本更新时命令也会变化，便于重新审阅。安装只合并大壮自己的六个事件处理命令，写入前再检查原配置。是否信任命令由 Codex 管理。
2. **筛选。** Codex 通过标准输入把事件交给 [codex-stop.py](../desktop/codex-stop.py)。Python 用 `-I -S` 隔离模块搜索路径，避免加载当前仓库的同名模块。`message()` 只取目录最后一段，并将会话和轮次编号一起做 SHA-256 摘要。同一会话里的下一轮会得到新摘要。原始回复不会经套接字发给大壮。
3. **接收。** 回到 `codexReceiver`。Unix 套接字放在仅当前用户可访问的目录里，无需监听网络端口。一次消息可能分多次到达，收齐换行符才解析。接收器记住最近 512 个摘要，避免同一轮重复响铃。大壮下线时脚本安静退出，不要求 Codex 重试。
4. **展示。** 在 [main.cjs](../desktop/main.cjs) 中搜索 `lastStop`。真实事件更新时间，测试事件只试送气泡，探测只确认通道。主进程把气泡合并到窗口快照，30 秒后清除，不写入存档。[Floating](../src/main.tsx) 给任务、生活提醒和晨报让位。[newCue](../desktop/state.mjs) 比较气泡序号，只由[小窝窗口](../src/store.ts)播放一次提示音。

运行 `node --test tests/codex.test.mjs`，观察重复投递、损坏配置和离线退出。接着运行 `npm run build` 和 `node tests/codex-desktop.mjs`。[桌面测试](../tests/codex-desktop.mjs) 在临时目录里运行真实脚本，用样例事件检查气泡、声音和解除联动。它不会修改个人 Codex 配置。要验证 Codex 本身是否已信任并执行 Hook，请按 [README](../README.md) 的步骤发送一条真实消息。

## 第九课　多项目怎样共用一只桌宠

打开 [codex-activity.py](../desktop/codex-activity.py)。`UserPromptSubmit` 和旧版 Stop 对同一对会话及轮次编号计算相同的摘要，因此[任务表](../desktop/codex-tasks.mjs)能把开始与结束配对。目录只用于展示。另一个会话摘要用于处理没有轮次编号的 `SessionEnd`。会话结束只清掉该会话还在执行的任务，刚收到的最终回复可以保留。

1. 在 `accept` 里看 `PermissionRequest` 对应的 `request`。这个事件只说明某项操作请求了权限。即使几秒后仍未收到 `PostToolUse`，工具也可能已获自动批准、正在运行。因此这两个事件只刷新已有轮次的活跃时间，单独收到它们不会创建任务或弹出提示。
2. [主进程](../desktop/main.cjs) 每秒调用 `tick` 清理过期记录。执行中的任务排在已回复任务之前。只有小窝能拿到任务列表，桌宠只需要优先级最高的活动状态和当前气泡。退出后不恢复。
3. [WorkList](../src/Codex.tsx) 只在可见且有任务计时时每秒更新本地时钟。已回复任务用结束时刻减去开始时刻，切换页面不会重置计时。

运行 `node --test tests/codex.test.mjs`。先读同名并行轮次测试，观察第 4 秒和第 60 秒仍无进展时如何保留打字状态，再看升级测试如何保留原来的 Stop。

## 第十课　键盘、眼镜和问号牌怎样跟上大壮

先在 [Puppy.tsx](../src/Puppy.tsx) 查找 `codexWork`。只在闲置、允许提醒且有任务正在执行时把姿势切到 `typing`。用户拖动时上层传入 `drag`，松手后从最新任务状态重新判断。回复动作由 [Floating](../src/main.tsx) 触发一次，计时刷新不会重复触发。

- **模型挂在哪里**　[coding.ts](../src/coding.ts) 把眼镜挂在头上，电脑放在狗的局部坐标里，屏幕绕键盘边缘的铰链转动。40 个按键使用 `InstancedMesh` 共用一次绘制。场景关闭时 [disposeMeshes](../src/mesh.ts) 一并释放实例缓冲。
- **怎样交替落爪**　[shiba.ts](../src/shiba.ts) 中的两只前爪共用一个 `stroke` 节拍，左右符号相反。肩关节前旋时，脚掌向相反方向补偿，落下时接近键面。打字和举牌的权重由帧间隔推进，改变帧率不会改变动作时长。
- **保留的问号牌模型**　从 v0.4.8 起，Codex 联动不再触发 `question`，仍可在模型代码里学习举牌动作。从右前爪腕部的位置，加上肩关节和躯干的平移，得到手柄在狗坐标系中的位置。手柄只跟随爪子移动，牌面仍然朝向用户。[touch.ts](../src/touch.ts) 同步投影牌子和电脑，在道具收起时停用对应点击区域。

在 Mac 上运行 `npm run build` 和 `node tests/codex-desktop.mjs`。打开输出的临时目录，对照 `typing.png`、`tasks.png` 和 `codex.png` 观察打字、并行任务和完成提醒。测试使用本地样例事件，不会发出真实授权请求。

## 第十一课　桌面端与 Hook 如何共用一次提醒

在 [codex-desktop.mjs](../desktop/codex-desktop.mjs) 查找 `desktopReader`。数据库的时间戳精确到秒，任务表和 JS 时钟使用毫秒。读出时间后乘 1000，任务计时就能沿用原有逻辑。后台线程只查询两张表里的元数据，主线程不等待 SQLite 查询。

1. **筛选。** 先找两小时内更新的最多 256 个本机桌面用户会话，再按会话编号查轮次。排除归档、后台审核和子代理。每秒检查 SQLite 的 `data_version`，数据未变化时最多每 30 秒重算一次过期状态。
2. **识别变化。** 首次检查记录基线，仅恢复仍在运行的任务。后续检查覆盖最近 30 秒内结束的轮次，避免几百毫秒就结束的任务从两次检查之间漏掉。失败和中断走静默清理。读取失败会关闭只读连接，稍后重试。
3. **去重。** 对照 [Python Stop 脚本](../desktop/codex-stop.py) 与 `identity`，两边都对相同的会话编号和轮次编号做摘要，包括 JSON 逗号后的空格。[任务表](../desktop/codex-tasks.mjs) 记住已经结束的摘要。后到的信号可以补齐来源和时间，只有首次完成能创建气泡。
4. **显示。** [主进程](../desktop/main.cjs) 把两路信号交给 `receiveCodex`，窗口复用原来的动作和声音逻辑。[开发页](../src/Codex.tsx) 分开展示桌面端读取状态和脚本检测结果。关闭同步时终止后台线程，旧线程迟到的消息会被忽略。
5. **同步权限。** [配置检查](../desktop/codex.mjs) 的 `installed()` 用于识别仍需清理的条目。`status()` 只有在六个事件和两份脚本完整时才返回 `ready`。主进程的 `canSyncDesktop` 在发起查询和接收结果时各检查一次，失效时终止线程并移除桌面任务。脚本信任仍由用户在 Codex 中决定。
   `refreshHooks` 即使在关闭桌面同步时也会检查正在监听的 Hook，把 `codexHookStatus` 独立发给开发页。`inspect()` 同时判断 Stop 是否完整。活动条目损坏时收起无法跟踪的任务，保留有效的 Stop 提醒。接收器先交给主进程处理，接受后才写入 `seen`，被拒绝的轮次恢复后可以重投。
6. **隐私模式。** `codexView` 在主进程构造窗口快照，只保留任务状态、来源和本次启动的编号。气泡使用递增序号去重，切换开关不会再响一次。可对照[桌面回归测试](../tests/codex-desktop.mjs)，观察配置残缺、关闭后恢复配置及两个窗口的字段差异。

使用支持 `node:sqlite` 的 Node.js 22.13 或更高版本，运行 `node --test tests/codex-sync.test.mjs`。查看[最小测试数据库](../tests/codex-fixture.mjs)，它没有聊天正文表。运行 `npm run build` 和 `node tests/codex-desktop.mjs`，可用独立临时目录检查 3D 姿势、音频次数及关闭后恢复。

## 其他模块在哪里

| 想弄明白的问题 | 阅读入口 |
| --- | --- |
| 晨报何时补发，天气断网怎么办 | [briefing.mjs](../desktop/briefing.mjs) 的 `morningAction`、`weatherService` 和 [Briefing.tsx](../src/Briefing.tsx) 的 `useForecast`。提醒按 Mac 本地时间，预报按北京时间校验日期。 |
| 哪些数据关机后还在 | [state.mjs](../desktop/state.mjs) 的 `snapshot` 去掉临时活动与气泡期限。[main.cjs](../desktop/main.cjs) 的 `view` 会再加入收件箱摘要和系统登录项状态。 |
| 开机自启开关为什么有时看不到 | [login.mjs](../desktop/login.mjs) 只给已打包的 Mac 应用提供系统登录项接口。 |
| 透明区域为什么可以点穿 | [Puppy.tsx](../src/Puppy.tsx) 的 `useClickThrough` 在鼠标移动和每帧投影后用 `pickPart` 判断光标下有没有大壮，[主进程](../desktop/main.cjs) 的 `hit` 处理系统鼠标穿透。 |
| 界面布局与气泡位置 | [style.css](../src/style.css) 里的 `.hero`、`.floating` 和 `.alert`，以及 [briefing.css](../src/briefing.css) 里的 `.brief-content`。 |
| 最终应用包里有什么 | [vite.config.ts](../vite.config.ts) 设置前端资源相对路径，[package.mjs](../desktop/package.mjs) 选择打包文件、制作图标并做本地签名。 |

## 动手练习

| 练习 | 从哪里开始 | 怎样验证 |
| --- | --- | --- |
| 让「一刻钟后」的解析规则一目了然 | 在 [taskText.test.mjs](../tests/taskText.test.mjs) 添加自己的例句，断言标题和延时 `900000` | `node --test tests/taskText.test.mjs` |
| 查明「周五9点」的分词过程 | 给 `parseTask` 设置断点，对照 `days`、`clockText`、`clocks` | 观察遮住日期前后，字符串长度是否相同 |
| 观察两次投递的区别 | 读 [inbox.test.mjs](../tests/inbox.test.mjs) 中的临时目录用例，再看 [desktop.mjs](../tests/desktop.mjs) 中的 `deliver` | `node --test tests/inbox.test.mjs` |
| 验证帧率对落地的影响 | 在 [motion.test.mjs](../tests/motion.test.mjs) 的帧率列表里加一档 | `node --test tests/motion.test.mjs` |

完整验证用 `npm test` 和 `npm run build`。要看两个窗口如何配合，可以执行 `npm run test:desktop`。它会启动带临时数据目录的 Electron，播放测试提示音，并在简报测试中尝试获取北京天气。
