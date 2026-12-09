import { useRef, useEffect, useState } from 'react'
import { motion, useInView } from 'framer-motion'

interface Stat {
  value: number
  suffix: string
  label: string
}

const STATS: Stat[] = [
  { value: 12000, suffix: '+', label: 'Деталей напечатано' },
  { value: 50, suffix: 'мкм', label: 'Мин. разрешение' },
  { value: 98, suffix: '%', label: 'Успешных заказов' },
  { value: 24, suffix: 'ч', label: 'Среднее время' },
]

function AnimatedCounter({ target, suffix, inView }: { target: number; suffix: string; inView: boolean }) {
  const [count, setCount] = useState(0)
  const hasAnimated = useRef(false)

  useEffect(() => {
    if (!inView || hasAnimated.current) return
    hasAnimated.current = true

    const duration = 2000
    const start = performance.now()

    const tick = (now: number) => {
      const elapsed = now - start
      const progress = Math.min(elapsed / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      setCount(Math.round(eased * target))

      if (progress < 1) requestAnimationFrame(tick)
    }

    requestAnimationFrame(tick)
  }, [inView, target])

  const formatted = count >= 1000
    ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}K`
    : String(count)

  return (
    <span className="font-[family-name:var(--font-display)] text-4xl md:text-5xl lg:text-6xl font-bold text-amber">
      {formatted}{suffix}
    </span>
  )
}

export default function Stats() {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-80px' })

  return (
    <section className="relative py-20 md:py-28 overflow-hidden" ref={ref}>
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />
      <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="absolute inset-0 bg-gradient-to-r from-amber/[0.02] via-transparent to-copper/[0.02]" />

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-12">
          {STATS.map((stat, i) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 30 }}
              animate={inView ? { opacity: 1, y: 0 } : {}}
              transition={{ delay: i * 0.1, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
              className="text-center"
            >
              <AnimatedCounter target={stat.value} suffix={stat.suffix} inView={inView} />
              <div className="mt-2 w-8 h-px bg-stone mx-auto" />
              <p className="mt-3 font-[family-name:var(--font-mono)] text-xs text-fog tracking-[0.2em] uppercase">
                {stat.label}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  )
}
