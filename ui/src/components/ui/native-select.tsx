import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

// shadcn/ui native select: a real <select> (fast, keyboard friendly) in the shadcn look.
function NativeSelect({ className, wrapperClassName, ...props }: React.ComponentProps<'select'> & { wrapperClassName?: string }) {
  return (
    <div data-slot="native-select-wrapper" className={cn('relative min-w-0 flex-1', wrapperClassName)}>
      <select
        data-slot="native-select"
        className={cn(
          'h-7 w-full min-w-0 appearance-none rounded-md border border-input bg-background py-0 pr-6 pl-2 text-xs shadow-xs outline-none disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
          className
        )}
        {...props}
      />
      <ChevronDown className="pointer-events-none absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2 opacity-50" aria-hidden />
    </div>
  )
}

export { NativeSelect }
