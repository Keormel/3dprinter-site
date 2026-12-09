import { useState, useRef } from 'react'
import { motion, useInView, AnimatePresence } from 'framer-motion'

interface Material {
  id: string
  name: string
  fullName: string
  color: string
  accentHex: string
  strength: number
  flexibility: number
  temperature: number
  finish: string
  desc: string
  useCases: string[]
}

const MATERIALS: Material[] = [
  {
    id: 'pla',
    name: 'PLA',
    fullName: 'Полилактид',
    color: 'from-teal/20 to-teal/5',
    accentHex: '#2dd4a8',
    strength: 65,
    flexibility: 25,
    temperature: 40,
    finish: 'Гладкая, матовая',
    desc: 'Самый популярный материал для 3D-печати. Биоразлагаемый, легко печатается, отличное качество поверхности. Идеален для прототипов, декоративных изделий и концептуальных моделей.',
    useCases: ['Прототипы', 'Декор', 'Образование'],
  },
  {
    id: 'petg',
    name: 'PETG',
    fullName: 'Полиэтилентерефталатгликоль',
    color: 'from-cyan/20 to-cyan/5',
    accentHex: '#22d3ee',
    strength: 75,
    flexibility: 40,
    temperature: 60,
    finish: 'Глянцевая, есть прозрачные варианты',
    desc: 'Отличная химическая стойкость и долговечность. Сочетает простоту печати PLA с улучшенными механическими свойствами. Доступны пищевые варианты.',
    useCases: ['Функциональные детали', 'Пищевые ёмкости', 'Улица'],
  },
  {
    id: 'abs',
    name: 'ABS',
    fullName: 'Акрилонитрилбутадиенстирол',
    color: 'from-amber/20 to-amber/5',
    accentHex: '#e8a634',
    strength: 80,
    flexibility: 35,
    temperature: 85,
    finish: 'Шлифуемая, окрашиваемая',
    desc: 'Инженерный рабочий материал. Высокая ударопрочность, термостойкость и универсальность постобработки. Применяется в автомобилестроении, электронике и товарах широкого потребления.',
    useCases: ['Инженерия', 'Автомобили', 'Электроника'],
  },
]

function StatBar({ label, value, accentHex }: { label: string; value: number; accentHex: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between font-[family-name:var(--font-mono)] text-xs">
        <span className="text-fog">{label}</span>
        <span className="text-mist">{value}%</span>
      </div>
      <div className="h-1 bg-ash overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${value}%` }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="h-full"
          style={{ background: accentHex }}
        />
      </div>
    </div>
  )
}

export default function Materials() {
  const [active, setActive] = useState(0)
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-100px' })
  const mat = MATERIALS[active]

  return (
    <section id="materials" className="relative py-24 md:py-32 overflow-hidden">
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8" ref={ref}>
        <motion.div
          initial={{ opacity: 0 }}
          animate={inView ? { opacity: 1 } : {}}
          transition={{ duration: 0.6 }}
          className="text-center mb-16"
        >
          <span className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase">
            Материалы и технологии
          </span>
          <h2 className="mt-4 font-[family-name:var(--font-display)] text-4xl md:text-5xl lg:text-6xl font-bold text-ivory">
            Выберите <span className="text-amber">материал</span>
          </h2>
        </motion.div>

        <div className="flex flex-wrap justify-center gap-2 mb-12">
          {MATERIALS.map((m, i) => (
            <button
              key={m.id}
              onClick={() => setActive(i)}
              className={`relative px-5 py-3 font-[family-name:var(--font-mono)] text-sm tracking-wider uppercase transition-all duration-300 ${
                active === i
                  ? 'text-obsidian'
                  : 'text-fog hover:text-ivory border border-stone hover:border-fog'
              }`}
            >
              {active === i && (
                <motion.div
                  layoutId="material-tab"
                  className="absolute inset-0 bg-amber"
                  transition={{ type: 'spring', stiffness: 400, damping: 35 }}
                />
              )}
              <span className="relative z-10">{m.name}</span>
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={mat.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="grid md:grid-cols-2 gap-8 lg:gap-16"
          >
            <div className={`relative bg-gradient-to-br ${mat.color} border border-stone/50 p-8 md:p-12 min-h-[320px] flex items-center justify-center overflow-hidden`}>
              <div className="absolute inset-0 opacity-10">
                {Array.from({ length: 20 }, (_, i) => (
                  <div
                    key={i}
                    className="absolute h-px w-full"
                    style={{
                      top: `${(i / 20) * 100}%`,
                      background: `linear-gradient(90deg, transparent, ${mat.accentHex}22, transparent)`,
                    }}
                  />
                ))}
              </div>

              <div className="text-center relative z-10">
                <motion.div
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.5 }}
                  className="font-[family-name:var(--font-display)] text-7xl md:text-8xl font-bold"
                  style={{ color: mat.accentHex }}
                >
                  {mat.name}
                </motion.div>
                <p className="mt-2 font-[family-name:var(--font-mono)] text-xs text-fog tracking-widest">
                  {mat.fullName}
                </p>
              </div>
            </div>

            <div className="space-y-6">
              <p className="text-mist leading-relaxed">{mat.desc}</p>

              <div className="space-y-4">
                <StatBar label="Прочность" value={mat.strength} accentHex={mat.accentHex} />
                <StatBar label="Гибкость" value={mat.flexibility} accentHex={mat.accentHex} />
                <StatBar label="Термостойкость" value={mat.temperature} accentHex={mat.accentHex} />
              </div>

              <div>
                <span className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase">
                  Поверхность
                </span>
                <p className="mt-1 text-ivory text-sm">{mat.finish}</p>
              </div>

              <div>
                <span className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase">
                  Подходит для
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {mat.useCases.map((use) => (
                    <span
                      key={use}
                      className="px-3 py-1.5 text-xs font-[family-name:var(--font-mono)] border border-stone text-mist tracking-wider"
                    >
                      {use}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  )
}
