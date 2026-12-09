import { useState, useRef } from 'react'
import { motion, useInView, AnimatePresence } from 'framer-motion'
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'

interface GalleryItem {
  id: number
  title: string
  material: string
  time: string
  layers: string
  color: string
  desc: string
}

const ITEMS: GalleryItem[] = [
  {
    id: 1,
    title: 'Архитектурная модель',
    material: 'PLA',
    time: '14ч 30м',
    layers: '0.12мм',
    color: '#2dd4a8',
    desc: 'Детализированная модель здания в масштабе 1:100 с видимой внутренней структурой через полупрозрачные стенки.',
  },
  {
    id: 2,
    title: 'Механическая сборка',
    material: 'ABS',
    time: '8ч 15м',
    layers: '0.16мм',
    color: '#e8a634',
    desc: 'Полностью рабочий планетарный редуктор, напечатанный как единая деталь с подвижными элементами. Постобработка парами ацетона.',
  },
  {
    id: 3,
    title: 'Органическая скульптура',
    material: 'PLA',
    time: '6ч 40м',
    layers: '0.08мм',
    color: '#c95d3a',
    desc: 'Параметрическое арт-произведение, созданное на основе математических уравнений. Ультратонкие слои передают каждый изгиб.',
  },
  {
    id: 4,
    title: 'Корпус устройства',
    material: 'PETG',
    time: '5ч 10м',
    layers: '0.16мм',
    color: '#d4845a',
    desc: 'Прочный корпус для электроники с точными отверстиями под разъёмы и интегрированными креплениями.',
  },
  {
    id: 5,
    title: 'Рама дрона',
    material: 'PETG',
    time: '11ч 50м',
    layers: '0.16мм',
    color: '#22d3ee',
    desc: 'Лёгкая и прочная рама квадрокоптера со встроенными каналами для проводки и виброизоляционными креплениями.',
  },
]

function PlaceholderVisual({ item, large }: { item: GalleryItem; large?: boolean }) {
  const size = large ? 200 : 120
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" className="opacity-60">
      {Array.from({ length: 8 }, (_, i) => {
        const r = 20 + i * 6
        const opacity = 0.15 + i * 0.08
        return (
          <circle
            key={i}
            cx="60"
            cy="60"
            r={r}
            fill="none"
            stroke={item.color}
            strokeWidth="0.5"
            opacity={opacity}
          >
            <animateTransform
              attributeName="transform"
              type="rotate"
              from={`0 60 60`}
              to={`${i % 2 === 0 ? 360 : -360} 60 60`}
              dur={`${10 + i * 2}s`}
              repeatCount="indefinite"
            />
          </circle>
        )
      })}
      <polygon
        points={
          item.id === 1 ? '60,25 90,55 80,95 40,95 30,55' :
          item.id === 2 ? '60,20 95,45 85,90 35,90 25,45' :
          item.id === 3 ? '60,15 100,60 60,105 20,60' :
          item.id === 4 ? '40,30 80,30 90,70 50,95 20,70' :
          '60,20 100,50 90,90 30,90 20,50'
        }
        fill="none"
        stroke={item.color}
        strokeWidth="1"
        opacity="0.4"
      />
    </svg>
  )
}

export default function Gallery() {
  const [current, setCurrent] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-100px' })

  const item = ITEMS[current]

  const next = () => setCurrent((c) => (c + 1) % ITEMS.length)
  const prev = () => setCurrent((c) => (c - 1 + ITEMS.length) % ITEMS.length)

  return (
    <section id="gallery" className="relative py-24 md:py-32 overflow-hidden">
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8" ref={ref}>
        <motion.div
          initial={{ opacity: 0 }}
          animate={inView ? { opacity: 1 } : {}}
          className="mb-16"
        >
          <span className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase">
            Витрина
          </span>
          <h2 className="mt-4 font-[family-name:var(--font-display)] text-4xl md:text-5xl lg:text-6xl font-bold text-ivory">
            Наши <span className="text-amber">работы</span>
          </h2>
        </motion.div>

        <div className="grid lg:grid-cols-[1fr,1fr] gap-8 lg:gap-12">
          <div className="relative bg-graphite border border-stone/50 aspect-square flex items-center justify-center overflow-hidden group">
            <AnimatePresence mode="wait">
              <motion.div
                key={item.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.05 }}
                transition={{ duration: 0.5 }}
                className="flex items-center justify-center"
              >
                <PlaceholderVisual item={item} large />
              </motion.div>
            </AnimatePresence>

            <button
              onClick={() => setExpanded(!expanded)}
              className="absolute top-4 right-4 p-2 bg-obsidian/60 border border-stone/50 text-fog hover:text-ivory transition-colors opacity-0 group-hover:opacity-100"
              aria-label="Развернуть"
            >
              <Maximize2 size={16} />
            </button>

            <div className="absolute bottom-4 left-4 right-4 flex justify-between items-center">
              <button
                onClick={prev}
                className="p-2 bg-obsidian/60 border border-stone/50 text-fog hover:text-amber transition-colors"
                aria-label="Предыдущий"
              >
                <ChevronLeft size={20} />
              </button>
              <span className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-widest">
                {String(current + 1).padStart(2, '0')} / {String(ITEMS.length).padStart(2, '0')}
              </span>
              <button
                onClick={next}
                className="p-2 bg-obsidian/60 border border-stone/50 text-fog hover:text-amber transition-colors"
                aria-label="Следующий"
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </div>

          <div className="flex flex-col justify-between">
            <div>
              <AnimatePresence mode="wait">
                <motion.div
                  key={item.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.4 }}
                >
                  <h3 className="font-[family-name:var(--font-display)] text-2xl md:text-3xl font-semibold text-ivory">
                    {item.title}
                  </h3>
                  <p className="mt-4 text-fog leading-relaxed">{item.desc}</p>

                  <div className="mt-8 grid grid-cols-3 gap-3">
                    <div className="border border-stone/50 p-3 md:p-4">
                      <span className="font-[family-name:var(--font-mono)] text-[10px] md:text-xs text-fog tracking-wider uppercase block">
                        Материал
                      </span>
                      <span className="mt-1 text-ivory font-[family-name:var(--font-mono)] text-sm font-semibold block">
                        {item.material}
                      </span>
                    </div>
                    <div className="border border-stone/50 p-3 md:p-4">
                      <span className="font-[family-name:var(--font-mono)] text-[10px] md:text-xs text-fog tracking-wider uppercase block">
                        Время печати
                      </span>
                      <span className="mt-1 text-ivory font-[family-name:var(--font-mono)] text-sm font-semibold block">
                        {item.time}
                      </span>
                    </div>
                    <div className="border border-stone/50 p-3 md:p-4">
                      <span className="font-[family-name:var(--font-mono)] text-[10px] md:text-xs text-fog tracking-wider uppercase block">
                        Разрешение
                      </span>
                      <span className="mt-1 text-ivory font-[family-name:var(--font-mono)] text-sm font-semibold block">
                        {item.layers}
                      </span>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="mt-8 flex gap-2 overflow-x-auto pb-2">
              {ITEMS.map((it, i) => (
                <button
                  key={it.id}
                  onClick={() => setCurrent(i)}
                  className={`flex-shrink-0 w-16 h-16 md:w-20 md:h-20 border flex items-center justify-center transition-all duration-300 ${
                    current === i
                      ? 'border-amber bg-amber/5'
                      : 'border-stone/50 hover:border-fog bg-graphite'
                  }`}
                  aria-label={it.title}
                >
                  <PlaceholderVisual item={it} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-obsidian/95 backdrop-blur-xl flex items-center justify-center p-8"
            onClick={() => setExpanded(false)}
          >
            <motion.div
              initial={{ scale: 0.8 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.8 }}
              className="max-w-2xl w-full aspect-square bg-graphite border border-stone/50 flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <PlaceholderVisual item={item} large />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
