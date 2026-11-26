# dsh-restart —— 输入框边上的「重启」按钮

给 DeepSeek Harness 加一个能真把应用关掉重开的按钮。就一个图标 `↻ 重启`，挂在对话输入框左边那一排（跟「记忆开」同一个位置，order 200）。

## 装法（从本仓库）

```bash
git clone https://github.com/jmw12138/dsh-restart.git
# 拷到插件目录
cp -r dsh-restart "$USERPROFILE/.dsh/plugins/dsh-restart"   # Windows: %USERPROFILE%\.dsh\plugins\dsh-restart
```

然后在 profile 里手工挂两处（desktop profile 不接受 `dsh plugin add`）：

1. 软链：`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-restart` → 插件目录（junction 即可）
2. `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` 末尾加：

```yaml
- insert:
    - id: dsh-restart
```

改 patch 前先备份。改完**完全退出 DSH 再打开**（首屏/常驻条目在启动时收集）。

> 需要 Node 20+；只在 Windows 桌面端验证过（`schtasks` 兜底那条路是 Windows 专用）。

## 怎么用

1. 点一下 → 按钮变红变成「确认重启？」，4 秒内不再点就自己撤回。
2. 再点一下 → 真的重启。界面会先短暂无响应，然后整个窗口重新打开，打开后还是原来那个会话。

重启会把这**一整轮**正在跑的对话一起带走（当前这一轮会被截断，DSH 重启后走崩溃恢复补个收尾）。所以：手别抖，等它答完再点。

## 它是怎么重启的

两半：

- `lib/host.js`（宿主）—— 挂两条路由：
  - `GET /dsh-restart/info`：`{ok, platform, pid, electron, exe, canRestart}`
  - `POST /dsh-restart/run`：真重启
- `lib/client.js`（界面）—— `conversation.input.left` 上那个 chip。
- `lib/restart.ps1`（脚本）—— 真正干活的：等 0.7 秒 → 关窗口 → 最多等 10 秒 → 还没退就 `Stop-Process -Force` → 从原目录 `Start-Process` 拉起 → 等 5 秒确认还活着，没活再拉一次。

`POST /run` 的顺序：

1. `import('electron')` → `app.relaunch()` + `app.quit()`。插件宿主如果就在 Electron 主进程里，这条最干净。
2. 退路：写个临时 `.cmd` 到 `%TEMP%`，用 `schtasks` 建一个一次性计划任务并 `/Run` 它。计划任务由任务计划程序服务托管，**跟 DSH 的进程树彻底无关**，所以主进程死了它也照跑。

### 为什么不用别的办法

- `spawn(detached: true)`：插件宿主是 DSH 主进程的子进程，孙进程可能被同一个作业对象连坐，主进程一死就陪葬 —— 脚本还没来得及拉起新窗口就没了。
- WMI `Win32_Process.Create`：本机实测，WMI 起的 `cmd.exe` 里再起 `powershell.exe` 会「拒绝访问」（exit 5），脚本根本跑不起来（已排除 Defender ASR，规则是空的）。
- 所以最后选了计划任务。实测链路：任务 → `cmd.exe /c 临时.cmd` → `powershell -File restart.ps1 -Exe "..."`，`-DryRun` 能正确列出 8 个进程、认出主窗口。

## 装了哪些东西（要卸就删这几处）

- 插件本体：`%USERPROFILE%\.dsh\plugins\dsh-restart\`（就是这个目录）
- profile 里的软链：`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-restart` → 上面那个目录（junction）
- profile 补丁：`%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` 末尾的 `- insert: - id: dsh-restart` 块（每次改它前都留了 `.bak-<时间戳>`）

**不能**用 `dsh plugin --profile desktop add`：desktop 这个 profile 是桌面端独占管理的，CLI 会直接拒绝（`profile "desktop" is managed exclusively by the Electron application`）。

## 排错

- 按钮在、点了没反应：开控制台看 `POST /dsh-restart/run` 的返回，`reason` 里会写清楚（没启动器 / 计划任务点火失败）。
- 想先看看脚本会动哪些进程（不杀）：
  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File lib\restart.ps1 -Exe "H:\DSH\DeepSeek Harness.exe" -DryRun
  ```
- 残留的计划任务：`schtasks /Delete /F /TN dsh-restart-once`（正常流程里 `.cmd` 自己会删）。
- 环境变量 `DSH_RESTART_EXE` 可以强行指定要拉起的 exe（换部署时用）。
