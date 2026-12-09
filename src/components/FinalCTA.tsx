import { useRef } from 'react'
import { motion, useInView } from 'framer-motion'

export default function FinalCTA() {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-100px' })

  return (
    <section className="relative py-32 md:py-48 overflow-hidden" ref={ref}>
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="absolute inset-0 overflow-hidden">
        {Array.from({ length: 30 }, (_, i) => (
          <div
            key={i}
            className="absolute h-px bg-gradient-to-r from-transparent via-amber/10 to-transparent"
            style={{
              top: `${(i / 30) * 100}%`,
              left: `${Math.sin(i * 0.5) * 20}%`,
              right: `${Math.cos(i * 0.3) * 20}%`,
              transform: `rotate(${Math.sin(i * 0.2) * 2}deg)`,
            }}
          />
        ))}
      </div>

      <div className="relative max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <motion.div
          initial={{ opacity: 0, y: 50 }}
          animate={inView ? { opacity: 1, y: 0 } : {}}
          transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
        >
          <span className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase">
            Готовы создать?
          </span>

          <h2 className="mt-6 font-[family-name:var(--font-display)] text-5xl sm:text-6xl md:text-7xl lg:text-8xl font-bold text-ivory leading-[0.95]">
            ИЗ ЦИФРЫ
            <br />
            <span className="text-amber">В РЕАЛЬНОСТЬ</span>
          </h2>

          <motion.p
            initial={{ opacity: 0 }}
            animate={inView ? { opacity: 1 } : {}}
            transition={{ delay: 0.3, duration: 0.6 }}
            className="mt-8 text-fog text-lg max-w-lg mx-auto"
          >
            Ваш дизайн ждёт, чтобы стать чем-то осязаемым. Загрузите модель — и мы воплотим её в жизнь.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={inView ? { opacity: 1, y: 0 } : {}}
            transition={{ delay: 0.5, duration: 0.6 }}
            className="mt-12 inline-block"
          >
            <a
              href="#order"
              onClick={(e) => { e.preventDefault(); document.querySelector('#order')?.scrollIntoView({ behavior: 'smooth' }) }}
              className="group relative px-12 py-5 bg-amber text-obsidian font-[family-name:var(--font-mono)] text-base font-semibold tracking-wider uppercase overflow-hidden inline-block"
            >
              <span className="relative z-10">Оформить заказ</span>
              <span className="absolute inset-0 bg-copper transform -translate-x-full group-hover:translate-x-0 transition-transform duration-500 ease-out" />
            </a>
          </motion.div>
        </motion.div>
      </div>
    </section>
  )
}
