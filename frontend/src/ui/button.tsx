import { cva } from 'class-variance-authority'
import type { ComponentProps } from 'react'

const buttonVariants = cva('ui-button', {
  variants: {variant: {ghost:'ghost', primary:'primary'}, size:{default:'default', icon:'icon'}},
  defaultVariants: {variant:'ghost', size:'default'},
})

export function Button({className, variant, size, title, ...props}: ComponentProps<'button'> & {
  variant?: 'ghost' | 'primary'; size?: 'default' | 'icon'
}) {
  return <button type="button" className={buttonVariants({ variant, size, className })} title={title} aria-label={size === 'icon' ? title : undefined} {...props}/>
}

