import { motion } from 'framer-motion'

const ITEMS = [
  'PLA', 'PETG', 'ABS',
  'ТОЧНОСТЬ 0.05ММ', 'СЛОЙ ЗА СЛОЕМ',
  'FDM', 'ПРОТОТИПЫ',
  'ПРОИЗВОДСТВО', 'КАСТОМНЫЕ ДЕТАЛИ',
  'ИНЖЕНЕРИЯ', '3D ПЕЧАТЬ',
]

export default function Marquee() {
  const doubled = [...ITEMS, ...ITEMS]

  return (
    <div className="relative py-6 overflow-hidden border-y border-stone/30 bg-graphite/50">
      <motion.div
        className="flex gap-8 whitespace-nowrap"
        animate={{ x: ['0%', '-50%'] }}
        transition={{
          x: { duration: 25, repeat: Infinity, ease: 'linear' },
        }}
      >
        {doubled.map((item, i) => (
          <span key={i} className="flex items-center gap-8">
            <span className="font-[family-name:var(--font-mono)] text-sm tracking-[0.2em] text-fog/40 uppercase">
              {item}
            </span>
            <span className="w-1.5 h-1.5 bg-amber/30 rotate-45 flex-shrink-0" />
          </span>
        ))}
      </motion.div>
    </div>
  )
}
