// DSH「一键重启」· 网页半边（零构建）
//
// 在对话输入框左边放一个「重启」小 chip，跟记忆那个 chip 同排。
// 点第一下只是变红问一句「确认重启？」—— 4 秒不动就自己撤回，防止手滑把会话点没。
// 点第二下才真的 POST /dsh-restart/run。
window.__ModuleLoader__.load({
  id: 'dsh-restart',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const inject = ['slots']

    const 路由 = '/dsh-restart'

    const 按钮样式 = (强调) => ({
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      padding: '4px 8px',
      fontSize: '13px',
      lineHeight: '18px',
      borderRadius: '6px',
      border: 'none',
      background: 'transparent',
      color: 强调 ? 'var(--dsw-alias-state-danger-primary, #d9534f)' : 'var(--dsw-alias-label-secondary, #888)',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    })

    function 图标() {
      return React.createElement(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 13,
          height: 13,
          'aria-hidden': true,
          style: { display: 'block', flex: 'none' },
        },
        React.createElement('path', {
          d: 'M8 2.4a5.6 5.6 0 1 1-5.3 3.8',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
        }),
        React.createElement('path', {
          d: 'M1.4 2.6v3.7h3.7',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * 三态：idle（重启）→ confirm（确认重启？）→ busy（重启中…）。
     * 出错就回到 idle，把原因挂到 title 上，不弹窗。
     */
    function RestartChip() {
      const [阶段, 设阶段] = React.useState('idle')
      const [说明, 设说明] = React.useState('')

      React.useEffect(() => {
        if (阶段 !== 'confirm' && 阶段 !== 'failed') return undefined
        const 计时 = setTimeout(() => {
          设阶段('idle')
          设说明('')
        }, 阶段 === 'confirm' ? 4000 : 6000)
        return () => clearTimeout(计时)
      }, [阶段])

      const 点 = (事件) => {
        事件.stopPropagation()
        if (阶段 === 'busy') return
        if (阶段 !== 'confirm') {
          设阶段('confirm')
          设说明('')
          return
        }
        设阶段('busy')
        fetch(`${路由}/run`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
          .then(async (响应) => {
            const 体 = await 响应.json().catch(() => ({}))
            if (!响应.ok || 体.ok === false) throw new Error(体.reason || `HTTP ${响应.status}`)
            // 正常路径下这会儿进程正在退出，界面马上会跟着断，不用再改状态。
          })
          .catch((错误) => {
            设阶段('failed')
            设说明(错误 instanceof Error ? 错误.message : String(错误))
          })
      }

      const 文案 = { idle: '重启', confirm: '确认重启？', busy: '重启中…', failed: '重启失败' }[阶段]
      const 提示 =
        说明 ||
        {
          idle: '重启 DeepSeek Harness',
          confirm: '再点一下就把 DSH 关掉重开（4 秒内有效）',
          busy: '正在重启，界面马上会断开重连…',
          failed: '重启没成功，鼠标停在这里看原因',
        }[阶段]

      return React.createElement(
        'button',
        {
          type: 'button',
          title: 提示,
          'aria-label': 提示,
          disabled: 阶段 === 'busy',
          onClick: 点,
          style: 按钮样式(阶段 === 'confirm' || 阶段 === 'failed'),
        },
        图标(),
        React.createElement('span', null, 文案),
      )
    }

    function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined) return
      slots.inject('conversation.input.left', () =>
        slots.register({ name: 'conversation.input.left', id: 'dsh-restart', order: 200 }, RestartChip),
      )
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
