import { ElMessage as message, type Message, type MessageParams } from 'element-plus'
import { notificationText } from '@/core/platform/NotificationText'

function compact(options: MessageParams): MessageParams {
  if (typeof options === 'string') return notificationText(options)
  if (options && typeof options === 'object' && 'message' in options && typeof options.message === 'string') {
    return { ...options, message: notificationText(options.message) }
  }
  return options
}

// Use the same formatting for ElMessage({...}), ElMessage.error(text), and this.$message.
// Leave VNodes, close handlers, duration and placement under the caller's control.
function typed(type: 'primary' | 'success' | 'warning' | 'info' | 'error'): Message['error'] {
  return (options, context) =>
    context === undefined ? message[type](compact(options)) : message[type](compact(options), context)
}

export const ElMessage: Message = Object.assign(
  (options?: MessageParams, context?: Parameters<Message>[1]) => message(compact(options), context),
  {
    primary: typed('primary'),
    success: typed('success'),
    warning: typed('warning'),
    info: typed('info'),
    error: typed('error'),
    closeAll: message.closeAll,
    closeAllByPlacement: message.closeAllByPlacement,
  },
)
