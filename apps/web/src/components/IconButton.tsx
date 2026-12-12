import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'
import { cn } from '../lib/utils.ts'
import { Button } from './ui/button.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: LucideIcon
  label: string
  size?: 'md' | 'sm'
  active?: boolean
}

export function IconButton({ icon: Icon, label, size = 'md', active = false, className, ...rest }: IconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size={size === 'sm' ? 'icon-xs' : 'icon-sm'}
            aria-label={label}
            className={cn(
              'inline-grid flex-none place-items-center rounded-(--r-sm) text-muted-foreground',
              size === 'sm' ? '[&_svg:not([class*=size-])]:size-3.5' : '[&_svg:not([class*=size-])]:size-[15px]',
              active && 'bg-(--active) text-foreground',
              className,
            )}
            {...rest}
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent className="pointer-events-none">{label}</TooltipContent>
    </Tooltip>
  )
}
