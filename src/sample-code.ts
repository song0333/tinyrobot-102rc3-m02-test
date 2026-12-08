export const SAMPLE_CODE = `/**
 * debounce —— 防抖：把一段时间内连续触发的调用合并成一次执行。
 * 常用于搜索框输入、窗口 resize、滚动加载等场景。
 */
export interface DebounceOptions {
  /** 首次调用是否立即执行一次（leading edge） */
  leading?: boolean
  /** 末次调用后是否补执行一次（trailing edge） */
  trailing?: boolean
}

export function debounce<T extends (...args: any[]) => void>(
  fn: T,
  wait = 300,
  options: DebounceOptions = {},
): T & { cancel: () => void } {
  const { leading = false, trailing = true } = options
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastArgs: Parameters<T> | null = null
  let hasPendingCall = false

  function invoke() {
    if (lastArgs) {
      fn(...lastArgs)
      lastArgs = null
      hasPendingCall = false
    }
  }

  function debounced(...args: Parameters<T>) {
    lastArgs = args
    hasPendingCall = true
    if (timer === null && leading) {
      invoke()
    }
    if (timer !== null) {
      clearTimeout(timer)
    }
    timer = setTimeout(() => {
      timer = null
      if (trailing && hasPendingCall) {
        invoke()
      }
    }, wait)
  }

  debounced.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    lastArgs = null
    hasPendingCall = false
  }

  return debounced as T & { cancel: () => void }
}
`
