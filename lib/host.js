// DSH「一键重启」· 宿主半边
//
// 干一件事：给界面一个能真把 DSH 重启掉的入口。
//
//   GET  /dsh-restart/info   告诉界面：现在什么环境、找不找得到 exe、能不能重启
//   POST /dsh-restart/run    真重启，按这个顺序试：
//     ① `import('electron')` → app.relaunch() + app.quit()
//        插件宿主如果就在 Electron 主进程里，这条最干净（跟崩溃恢复那个按钮同一套）。
//        实测本机插件宿主是 ELECTRON_RUN_AS_NODE 子进程（`--expose-internals index.js`），
//        拿不到 `app`，所以这一步基本会落空 —— 留着只是为了「换个部署也能用」。
//     ② 退路：写一个临时 .cmd，用**计划任务**（schtasks /Run）去执行它。
//        - 为什么不用 spawn(detached)：插件宿主是 DSH 主进程拉起来的子进程，
//          它 spawn 出来的孙子进程可能被同一个作业对象连坐，主进程一死就一起死，
//          脚本还没执行到「重新拉起 exe」就先陪葬。
//        - 为什么不用 WMI Win32_Process.Create：本机实测它起的 cmd 里再起 powershell 会
//          「拒绝访问」（exit 5），子进程被挡，脚本跑不起来。
//        - 计划任务由任务计划程序服务托管，跟我们的进程树彻底无关，实测可用。
//     .cmd 会跑 lib/restart.ps1：等 0.7 秒 → 关窗口 → 10 秒不退就强杀 → 重新拉起 → 自删任务。
//
// ⚠ 重启会把这个进程连同正在跑的那一轮一起带走。会话是事件日志，重启后照常打开；
//   被截断的那一轮由崩溃恢复补收尾。
import { execFile, spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export const name = 'dsh-restart'

/** 只要路由服务；缺了它这个插件什么都不做（而不是炸掉整个 profile）。 */
export const inject = ['webServer']

const 路由前缀 = '/dsh-restart'
const 计划任务名 = 'dsh-restart-once'
const 本包目录 = dirname(dirname(fileURLToPath(import.meta.url)))
const 脚本 = join(本包目录, 'lib', 'restart.ps1')
const 执行 = promisify(execFile)

/**
 * 只放行本机页面。桌面端把界面挂在 `dsh-app://app` 下，所以它不是 http 来源。
 * 有宿主自带的 `connection.requestRejection` 就先交给它，没有再看来源头。
 */
const 本机来源 = /^(?:dsh-app:|https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/?$)/i

function 找启动器() {
  if (process.platform !== 'win32') return undefined
  const 候选 = []
  if (process.env.DSH_RESTART_EXE) 候选.push(process.env.DSH_RESTART_EXE)
  const 可执行 = process.execPath || ''
  const 文件名 = basename(可执行).toLowerCase()
  // node.exe 只是运行器，不能当桌面端重启（不然会把 node 自己再开一遍）。
  if (/\.exe$/i.test(可执行) && 文件名 !== 'node.exe' && 文件名 !== 'electron.exe') {
    候选.push(可执行)
    const 根 = dirname(可执行)
    候选.push(join(根, 'DeepSeek Harness.exe'), join(根, '..', 'DeepSeek Harness.exe'))
  }
  for (const 路径 of 候选) {
    try {
      if (路径 && existsSync(路径)) return 路径
    } catch {
      /* 读不到就当没有 */
    }
  }
  return undefined
}

/**
 * 主路：在 Electron 主进程里直接调 app.relaunch()。
 * 返回 true = 已经排上重启；false = 不在 Electron 里（或拿不到 app），交给计划任务。
 */
async function 用Electron重启() {
  let 模块
  try {
    模块 = await import('electron')
  } catch {
    return false
  }
  const app = 模块?.app ?? 模块?.default?.app
  if (!app || typeof app.relaunch !== 'function' || typeof app.quit !== 'function') return false
  try {
    app.relaunch()
  } catch {
    return false
  }
  // 先让 HTTP 响应飞回去，再退出；不然界面看到的是「请求失败」。
  setTimeout(() => {
    try {
      app.quit()
    } catch {
      /* 退不掉就算了，至少 relaunch 已经登记上 */
    }
  }, 600)
  return true
}

/**
 * 退路：临时 .cmd + 计划任务。真正的动作全在 restart.ps1 里，这里只负责「点火」。
 * 返回批处理路径，失败就抛（带上 schtasks 的输出，方便看原因）。
 */
async function 用计划任务重启(启动器) {
  const 批处理 = join(tmpdir(), `dsh-restart-${process.pid}-${Date.now()}.cmd`)
  const 内容 = [
    '@echo off',
    `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${脚本}" -Exe "${启动器}"`,
    `schtasks /Delete /F /TN ${计划任务名} >nul 2>nul`,
    'del "%~f0" >nul 2>nul',
    '',
  ].join('\r\n')
  writeFileSync(批处理, 内容, 'utf8')

  const 选项 = { windowsHide: true, timeout: 15000 }
  await 执行('schtasks.exe', ['/Create', '/F', '/TN', 计划任务名, '/SC', 'ONCE', '/ST', '23:59', '/TR', `cmd.exe /c ${批处理}`], 选项)
  await 执行('schtasks.exe', ['/Run', '/TN', 计划任务名], 选项)
  return 批处理
}

export function apply(ctx) {
  const 回 = (res, 状态码, 内容) => {
    res.writeHead(状态码, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(内容))
  }

  const 拦住 = (req, res) => {
    let 拒
    try {
      const 连接 = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
      拒 = 连接 && typeof 连接.requestRejection === 'function' ? 连接.requestRejection(req) : undefined
    } catch {
      拒 = undefined
    }
    if (拒 !== undefined) {
      res.writeHead(拒 || 403, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(拒 === 401 ? 'unauthorized' : 'forbidden')
      return true
    }
    const 头 = req.headers || {}
    const 站 = String(头['sec-fetch-site'] || '').toLowerCase()
    const 源 = String(头.origin || '').trim()
    if (站 === 'cross-site' || (源 && !本机来源.test(源))) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return true
    }
    return false
  }

  const 挂路由 = (路径, handler) => {
    ctx.effect(() =>
      ctx.webServer.register({
        kind: 'exact',
        path: 路径,
        handler: async (req, res) => {
          try {
            if (拦住(req, res)) return
            await handler(req, res)
          } catch (错误) {
            回(res, 500, { ok: false, reason: String((错误 && 错误.message) || 错误) })
          }
        },
      }),
    )
  }

  挂路由(`${路由前缀}/info`, async (req, res) => {
    const 启动器 = 找启动器()
    回(res, 200, {
      ok: true,
      platform: process.platform,
      pid: process.pid,
      electron: Boolean(process.versions && process.versions.electron),
      exe: 启动器 ?? null,
      canRestart: Boolean(启动器) || Boolean(process.versions && process.versions.electron),
    })
  })

  挂路由(`${路由前缀}/run`, async (req, res) => {
    if (req.method !== 'POST') {
      回(res, 405, { ok: false, reason: '只接受 POST' })
      return
    }
    try {
      ctx.logger?.info?.('[dsh-restart] 收到重启请求')
    } catch {
      /* 没有 logger 就算了 */
    }

    if (await 用Electron重启()) {
      回(res, 200, { ok: true, how: 'electron' })
      return
    }

    const 启动器 = 找启动器()
    if (!启动器) {
      回(res, 501, { ok: false, reason: '找不到启动器：这个 DSH 既不在 Electron 里，也没有桌面端 exe' })
      return
    }

    try {
      const 批处理 = await 用计划任务重启(启动器)
      回(res, 200, { ok: true, how: 'task', batch: 批处理 })
    } catch (错误) {
      回(res, 500, { ok: false, reason: `计划任务点火失败：${String((错误 && 错误.stderr) || (错误 && 错误.message) || 错误)}` })
    }
  })
}
