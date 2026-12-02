import { Calendar, Heart } from 'lucide-react'

export default function CarInterestHint({ carId, interest, compact = false }) {
  const saved = interest?.wishlists?.[String(carId)] || 0
  const drives = interest?.testDrives?.[String(carId)] || 0
  if (saved < 1 && drives < 1) return null

  const savedLabel = compact
    ? `${saved} saved`
    : `Saved by ${saved} ${saved === 1 ? 'person' : 'people'}`
  const driveLabel = drives === 1 ? '1 test drive' : `${drives} test drives`

  return (
    <p
      className={`flex w-fit max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border border-slate-200/80 bg-gradient-to-r from-slate-100 to-white font-medium text-slate-600 ${
        compact
          ? 'mt-1.5 mb-1.5 px-1.5 py-0.5 text-[10px] leading-tight'
          : 'mt-2 mb-3 px-2.5 py-1 text-[11px] leading-tight sm:text-xs'
      }`}
    >
      {saved > 0 && (
        <span className="inline-flex items-center gap-1">
          <Heart className={`${compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} shrink-0 text-slate-500`} />
          <span>{savedLabel}</span>
        </span>
      )}
      {saved > 0 && drives > 0 && <span className="text-slate-300">·</span>}
      {drives > 0 && (
        <span className="inline-flex items-center gap-1">
          <Calendar className={`${compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} shrink-0 text-slate-500`} />
          <span>{driveLabel}</span>
        </span>
      )}
    </p>
  )
}
