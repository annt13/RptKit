import * as React from 'react'
import { Accordion as AccordionPrimitive } from 'radix-ui'
import { ChevronRightIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

function Accordion(props: React.ComponentProps<typeof AccordionPrimitive.Root>) {
  return <AccordionPrimitive.Root data-slot="accordion" {...props} />
}

function AccordionItem({ className, ...props }: React.ComponentProps<typeof AccordionPrimitive.Item>) {
  return <AccordionPrimitive.Item data-slot="accordion-item" className={cn('border-t border-border', className)} {...props} />
}

/** `sum` says what is inside, so a closed part still answers the common question. */
function AccordionTrigger({ className, children, sum, ...props }: React.ComponentProps<typeof AccordionPrimitive.Trigger> & { sum?: React.ReactNode }) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          'flex h-9 min-w-0 flex-1 items-center gap-2 px-3 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50 [&[data-state=open]>svg]:rotate-90',
          className
        )}
        {...props}
      >
        <ChevronRightIcon className="pointer-events-none size-3.5 shrink-0 text-muted-foreground transition-transform duration-200" />
        <span className="shrink-0 font-medium">{children}</span>
        <span className="ml-auto min-w-0 truncate text-muted-foreground">{sum}</span>
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  )
}

function AccordionContent({ className, children, ...props }: React.ComponentProps<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content data-slot="accordion-content" className="text-xs data-[state=closed]:hidden" {...props}>
      <div className={cn('flex flex-col gap-1.5 px-3 pb-3', className)}>{children}</div>
    </AccordionPrimitive.Content>
  )
}

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent }
