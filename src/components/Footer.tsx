const NAV = [
  { label: 'Процесс', href: 'process' },
  { label: 'Материалы', href: 'materials' },
  { label: 'Галерея', href: 'gallery' },
  { label: 'Заказ', href: 'order' },
]

export default function Footer() {
  return (
    <footer className="border-t border-stone/30 py-12">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-center gap-6">
            <span className="font-[family-name:var(--font-mono)] text-amber font-semibold tracking-[0.2em] text-sm uppercase">
              STRATUM
            </span>
            <span className="hidden md:block w-px h-4 bg-stone" />
            <span className="font-[family-name:var(--font-mono)] text-xs text-stone tracking-wider">
              Лаборатория 3D-печати
            </span>
          </div>

          <div className="flex items-center gap-6">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={`#${item.href}`}
                onClick={(e) => {
                  e.preventDefault()
                  document.querySelector(`#${item.href}`)?.scrollIntoView({ behavior: 'smooth' })
                }}
                className="font-[family-name:var(--font-mono)] text-xs text-fog hover:text-amber transition-colors tracking-wider uppercase"
              >
                {item.label}
              </a>
            ))}
          </div>

          <span className="font-[family-name:var(--font-mono)] text-xs text-stone tracking-wider">
            &copy; 2026 STRATUM
          </span>
        </div>
      </div>
    </footer>
  )
}
