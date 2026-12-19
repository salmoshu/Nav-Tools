import { watch, type Ref } from 'vue'

const inputSelector = '.data-input-dialog input, .data-input-dialog textarea'

function resolveDialogTextInput(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || !target.closest('.data-input-dialog')) return
  const input =
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      ? target
      : target
          .closest('.el-input')
          ?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea')
  if (input && !input.disabled && !input.readOnly) return input
}

// Teleported Element Plus controls may be replaced while a dialog remains open.
// Limit all focus work to that interval. The dialog CSS owns no-drag styling.
export function useDataInputFocus(visible: Ref<boolean>) {
  watch(
    visible,
    (show, _, cleanup) => {
      if (!show) return
      const prepareFields = () => {
        document
          .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(inputSelector)
          .forEach((element) => {
            element.spellcheck = false
          })
      }
      let input: HTMLInputElement | HTMLTextAreaElement | undefined
      let until = 0
      let frame: number | undefined
      const timers: number[] = []
      function cancel() {
        if (frame !== undefined) window.cancelAnimationFrame(frame)
        frame = undefined
        for (const timer of timers) window.clearTimeout(timer)
        timers.length = 0
        input = undefined
      }
      function restore() {
        if (!visible.value || !input || !input.isConnected || Date.now() > until) return
        // Never steal focus after another control was deliberately selected.
        const active = document.activeElement
        if (!active || active === document.body) input.focus({ preventScroll: true })
      }
      function pointer(event: Event) {
        cancel()
        input = resolveDialogTextInput(event.target)
        if (!input) return
        until = Date.now() + 300
        frame = window.requestAnimationFrame(restore)
        for (const ms of [0, 60, 160]) timers.push(window.setTimeout(restore, ms))
      }
      function blur(event: FocusEvent) {
        if (event.target !== input) return
        if (event.relatedTarget && event.relatedTarget !== document.body) cancel()
        else timers.push(window.setTimeout(restore, 0))
      }
      const observer = new MutationObserver((records) => {
        if (
          records.some((record) =>
            Array.from(record.addedNodes).some(
              (node) =>
                node instanceof HTMLElement &&
                (node.matches('.data-input-dialog,input,textarea') ||
                  node.closest('.data-input-dialog') ||
                  node.querySelector('.data-input-dialog')),
            ),
          )
        )
          prepareFields()
      })
      observer.observe(document.body, { childList: true, subtree: true })
      prepareFields()
      const events = ['pointerdown', 'mousedown', 'click']
      for (const event of events) document.addEventListener(event, pointer, true)
      document.addEventListener('focusout', blur, true)
      document.addEventListener('keydown', cancel, true)
      cleanup(() => {
        cancel()
        observer.disconnect()
        for (const event of events) document.removeEventListener(event, pointer, true)
        document.removeEventListener('focusout', blur, true)
        document.removeEventListener('keydown', cancel, true)
      })
    },
    { flush: 'post', immediate: true },
  )
}
