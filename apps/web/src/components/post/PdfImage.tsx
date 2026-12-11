import { useLayoutEffect, useRef, type ComponentProps } from 'react'

export function PdfImage({ blob, ...props }: Omit<ComponentProps<'img'>, 'src' | 'ref'> & { blob: Blob }) {
  const ref = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const url = URL.createObjectURL(blob)
    const img = ref.current!
    img.src = url
    return () => {
      img.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [blob])
  return <img ref={ref} {...props} />
}
