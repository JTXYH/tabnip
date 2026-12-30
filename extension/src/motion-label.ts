import type { Language } from './protocol.js'
import type { Motion } from './motion.js'

// Neither surface needs page content or a model-supplied display string.
const labels: Record<Motion, [string, string]> = {
  open: ['正在打开网页', 'Opening page'],
  read: ['正在读取页面', 'Reading page'],
  find: ['正在查找内容', 'Finding content'],
  up: ['正在向上滚动', 'Scrolling up'],
  down: ['正在向下滚动', 'Scrolling down'],
  click: ['正在点击按钮', 'Clicking'],
  hover: ['正在悬停', 'Hovering'],
  fill: ['正在输入文字', 'Typing'],
  select: ['正在选择选项', 'Selecting an option'],
  verify: ['正在核对结果', 'Checking result'],
  think: ['正在分析页面', 'Analyzing page'],
  idle: ['等待下一步', 'Waiting for next step'],
  loading: ['等待网页加载', 'Loading page'],
  login: ['等你登录', 'Sign in to continue'],
  confirm: ['等你确认', 'Confirmation needed'],
  blocked: ['需要你操作', 'Your help is needed'],
  human: ['网页助手已暂停', 'Assistant paused'],
  returned: ['等待助手确认', 'Waiting for assistant'],
  paused: ['任务已暂停', 'Task paused'],
  error: ['请核对上一步', 'Check the last step'],
  done: ['操作已完成', 'Action complete'],
}

export function motionLabel(motion: Motion, language: Language) {
  return labels[motion][language === 'zh' ? 0 : 1]
}
