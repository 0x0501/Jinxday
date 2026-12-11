import { cn } from '#/lib/utils'

/** The mark: a calendar with a confirmed check (source: new-icon.svg at the repo root). */
export function LogoMark({ className }: { className?: string }) {
  // new-icon.svg, with the viewBox cropped to the artwork so it reads at 16–24px
  return (
    // width/height keep it icon-sized even before the stylesheet has loaded (slow networks)
    <svg
      viewBox="150 178 724 724"
      width="24"
      height="24"
      aria-hidden
      className={cn('size-6 shrink-0', className)}
    >
      <rect x="176" y="266" width="664" height="614" rx="120" fill="#FAFAFC" />
      <path d="M176 386a120 120 0 0 1 120-120h424a120 120 0 0 1 120 120v40H176Z" fill="#006BFB" />
      <g fill="#C8DEFB">
        <rect x="310" y="190" width="76" height="171" rx="38" />
        <rect x="630" y="190" width="76" height="171" rx="38" />
      </g>
      <g fill="#A7CBFB">
        <rect x="259" y="490" width="132" height="122" rx="30" />
        <rect x="442" y="490" width="132" height="122" rx="30" />
        <rect x="259" y="663" width="132" height="122" rx="30" />
        <rect x="442" y="663" width="132" height="122" rx="30" />
      </g>
      <circle cx="690" cy="732" r="164" fill="#09BA75" />
      <path
        d="m621 732 50 50 97-97"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Logo({ className, mark }: { className?: string; mark?: string }) {
  return (
    <span
      className={cn('flex items-center gap-2 text-[15px] font-semibold tracking-tight', className)}
    >
      <LogoMark className={mark} />
      Jinx Day
    </span>
  )
}

/** In-page loading state: the logo over a sliding bar, matching the boot screen. */
export function LogoLoader({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn(
        'flex flex-col items-center justify-center gap-4 py-24 opacity-0 [animation:fade-in_.2s_ease-out_.3s_forwards]',
        className,
      )}
    >
      <LogoMark className="size-10" />
      <div className="relative h-[3px] w-24 overflow-hidden rounded-full bg-muted-foreground/20">
        <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-[#006bfb] [animation:jd-slide_1.1s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-none" />
      </div>
    </div>
  )
}
