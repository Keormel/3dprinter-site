import { Suspense } from 'react'
import { motion } from 'framer-motion'
import { ArrowDown } from 'lucide-react'
import HeroScene from './HeroScene'
import { useMousePosition } from '../hooks/useScrollProgress'

export default function Hero() {
  const mouse = useMousePosition()

  return (
    <section className="relative min-h-screen flex items-center justify-center overflow-hidden">
      <Suspense fallback={<div className="absolute inset-0 bg-obsidian" />}>
        <HeroScene />
      </Suspense>

      <div className="absolute inset-0 bg-gradient-to-b from-obsidian/40 via-transparent to-obsidian pointer-events-none" />

      <div className="relative z-10 max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 w-full pt-24 pb-16">
        <div className="grid lg:grid-cols-2 gap-8 items-center min-h-[70vh]">
          <div>
            <motion.div
              initial={{ opacity: 0, x: -40 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 1, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
              className="mb-6"
            >
              <span className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase">
                Точное производство
              </span>
              <div className="mt-2 w-16 h-px bg-amber" />
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 60 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 1.2, delay: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="font-[family-name:var(--font-display)] text-5xl sm:text-6xl md:text-7xl lg:text-8xl font-bold leading-[0.95] tracking-tight"
              style={{
                transform: `translate(${(mouse.x - 0.5) * -8}px, ${(mouse.y - 0.5) * -4}px)`,
              }}
            >
              <span className="block text-ivory">ВАША</span>
              <span className="block text-ivory">ИДЕЯ,</span>
              <span className="block text-amber mt-1">СЛОЙ ЗА</span>
              <span className="block text-amber">СЛОЕМ</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 1, delay: 0.8, ease: [0.16, 1, 0.3, 1] }}
              className="mt-8 text-fog text-lg md:text-xl max-w-md leading-relaxed"
            >
              Загрузите вашу 3D-модель. Выберите материал. Мы воплотим цифровой дизайн в физический объект с точностью до долей миллиметра.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, delay: 1.1, ease: [0.16, 1, 0.3, 1] }}
              className="mt-10 flex flex-wrap gap-4"
            >
              <a
                href="#order"
                onClick={(e) => { e.preventDefault(); document.querySelector('#order')?.scrollIntoView({ behavior: 'smooth' }) }}
                className="group relative px-8 py-4 bg-amber text-obsidian font-[family-name:var(--font-mono)] text-sm font-semibold tracking-wider uppercase overflow-hidden"
              >
                <span className="relative z-10">Оформить заказ</span>
                <span className="absolute inset-0 bg-copper transform -translate-x-full group-hover:translate-x-0 transition-transform duration-500 ease-out" />
              </a>
              <a
                href="#process"
                onClick={(e) => { e.preventDefault(); document.querySelector('#process')?.scrollIntoView({ behavior: 'smooth' }) }}
                className="px-8 py-4 border border-stone text-mist font-[family-name:var(--font-mono)] text-sm tracking-wider uppercase hover:border-amber hover:text-amber transition-all duration-300"
              >
                Как это работает
              </a>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1.5, delay: 0.4 }}
            className="hidden lg:flex items-center justify-center"
          >
            <div className="relative w-80 h-80">
              <div
                className="absolute inset-0 border border-stone/40 rounded-full"
                style={{
                  transform: `translate(${(mouse.x - 0.5) * 15}px, ${(mouse.y - 0.5) * 15}px)`,
                  transition: 'transform 0.3s ease-out',
                }}
              />
              <div
                className="absolute inset-6 border border-amber/20 rounded-full"
                style={{
                  transform: `translate(${(mouse.x - 0.5) * -10}px, ${(mouse.y - 0.5) * -10}px)`,
                  transition: 'transform 0.3s ease-out',
                }}
              />
              <div
                className="absolute inset-12 border border-copper/15 rounded-full"
                style={{
                  transform: `translate(${(mouse.x - 0.5) * 20}px, ${(mouse.y - 0.5) * 20}px)`,
                  transition: 'transform 0.3s ease-out',
                }}
              />
            </div>
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 2, duration: 1 }}
          className="absolute bottom-8 left-1/2 -translate-x-1/2"
        >
          <motion.div
            animate={{ y: [0, 8, 0] }}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          >
            <ArrowDown size={20} className="text-fog" />
          </motion.div>
        </motion.div>
      </div>
    </section>
  )
}
