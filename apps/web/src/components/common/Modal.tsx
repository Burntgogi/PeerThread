import { useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react'

interface ModalProps {
  label: string
  className: string
  children: ReactNode
  onClose: () => void
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>
}

export function Modal({ label, className, children, onClose, onKeyDown }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-label={label}
      aria-modal="true"
      className={`fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none ${className}`}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onClick={event => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]',
          )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length)
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }
        onKeyDown?.(event)
      }}
    >
      {children}
    </dialog>
  )
}
