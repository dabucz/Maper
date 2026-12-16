import { useRef, type HTMLAttributes } from 'react'
import { useLiquidGlass } from '../liquidGlass'

type Props = HTMLAttributes<HTMLDivElement> & { bezel?: number; refraction?: number; blur?: number }

export function Glass({ className = '', bezel, refraction, blur, children, ...rest }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useLiquidGlass(ref, { bezel, scale: refraction, blur })
  return (
    <div ref={ref} className={`glass ${className}`} {...rest}>
      {children}
    </div>
  )
}

export function Icon({ name, fill = false, className = '' }: { name: string; fill?: boolean; className?: string }) {
  return (
    <span className={`msr ${fill ? 'msr-fill' : ''} ${className}`} aria-hidden="true">
      {name}
    </span>
  )
}
