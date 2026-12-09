import { useRef } from 'react'
import { motion, useInView } from 'framer-motion'
import { Upload, Settings2, MessageSquare, CheckCircle2, Package } from 'lucide-react'

const STEPS = [
  {
    num: '01',
    icon: Upload,
    title: 'Загрузка модели',
    desc: 'Перетащите файл STL, OBJ или 3MF. Мы проанализируем геометрию, размеры и пригодность к печати.',
    detail: 'Макс. 150МБ · Автовосстановление сетки',
  },
  {
    num: '02',
    icon: Settings2,
    title: 'Настройка параметров',
    desc: 'Выберите материал, цвет и количество копий. Укажите особые пожелания в комментарии.',
    detail: '3 материала · 8 цветов',
  },
  {
    num: '03',
    icon: MessageSquare,
    title: 'Расчёт стоимости',
    desc: 'Наш специалист свяжется с вами, рассчитает точную стоимость и сроки выполнения заказа.',
    detail: 'Индивидуальный расчёт',
  },
  {
    num: '04',
    icon: CheckCircle2,
    title: 'Подтверждение заказа',
    desc: 'После согласования всех деталей и стоимости мы запускаем печать вашего изделия.',
    detail: 'Оплата после согласования',
  },
  {
    num: '05',
    icon: Package,
    title: 'Получение',
    desc: 'Готовое изделие проходит контроль качества и доставляется вам. Отслеживайте статус на каждом этапе.',
    detail: '3–7 рабочих дней · Гарантия качества',
  },
]

function StepCard({ step, index }: { step: typeof STEPS[0]; index: number }) {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-80px' })
  const Icon = step.icon

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, x: index % 2 === 0 ? -60 : 60, y: 40 }}
      animate={inView ? { opacity: 1, x: 0, y: 0 } : {}}
      transition={{ duration: 0.8, delay: index * 0.1, ease: [0.16, 1, 0.3, 1] }}
      className="group relative"
    >
      <div className="relative flex gap-6 md:gap-8 items-start">
        <div className="flex-shrink-0 relative">
          <div className="w-16 h-16 md:w-20 md:h-20 border border-stone group-hover:border-amber transition-colors duration-500 flex items-center justify-center relative overflow-hidden">
            <span className="absolute inset-0 bg-amber/5 scale-0 group-hover:scale-100 transition-transform duration-500 origin-center" />
            <Icon
              size={28}
              className="text-fog group-hover:text-amber transition-colors duration-500 relative z-10"
              strokeWidth={1.5}
            />
          </div>
          <span className="absolute -top-3 -left-3 font-[family-name:var(--font-mono)] text-amber/40 text-xs tracking-widest">
            {step.num}
          </span>
          {index < STEPS.length - 1 && (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 w-px h-16 md:h-24 bg-gradient-to-b from-stone to-transparent" />
          )}
        </div>

        <div className="pt-1 min-w-0">
          <h3 className="font-[family-name:var(--font-display)] text-xl md:text-2xl font-semibold text-ivory group-hover:text-amber transition-colors duration-300">
            {step.title}
          </h3>
          <p className="mt-2 text-fog text-sm md:text-base leading-relaxed max-w-md">
            {step.desc}
          </p>
          <span className="mt-3 inline-block font-[family-name:var(--font-mono)] text-xs text-stone group-hover:text-fog tracking-wider transition-colors duration-300">
            {step.detail}
          </span>
        </div>
      </div>
    </motion.div>
  )
}

export default function Process() {
  const headerRef = useRef(null)
  const headerInView = useInView(headerRef, { once: true, margin: '-80px' })

  return (
    <section id="process" className="relative py-24 md:py-32 overflow-hidden">
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-16" ref={headerRef}>
          <motion.span
            initial={{ opacity: 0 }}
            animate={headerInView ? { opacity: 1 } : {}}
            transition={{ duration: 0.6 }}
            className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase"
          >
            Как это работает
          </motion.span>
          <motion.h2
            initial={{ opacity: 0, y: 40 }}
            animate={headerInView ? { opacity: 1, y: 0 } : {}}
            transition={{ duration: 0.8, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 font-[family-name:var(--font-display)] text-4xl md:text-5xl lg:text-6xl font-bold text-ivory leading-tight"
          >
            От файла
            <br />
            к изделию
            <br />
            <span className="text-amber">за 5 шагов</span>
          </motion.h2>
          <motion.div
            initial={{ scaleX: 0 }}
            animate={headerInView ? { scaleX: 1 } : {}}
            transition={{ duration: 0.8, delay: 0.3 }}
            className="mt-6 w-24 h-px bg-amber origin-left"
          />
          <motion.p
            initial={{ opacity: 0 }}
            animate={headerInView ? { opacity: 1 } : {}}
            transition={{ duration: 0.6, delay: 0.4 }}
            className="mt-6 text-fog max-w-lg leading-relaxed"
          >
            Не нужен опыт в 3D-моделировании. Загрузите файл, выберите параметры — мы займёмся остальным.
          </motion.p>
        </div>

        <div className="max-w-2xl mx-auto flex flex-col gap-12 md:gap-16">
          {STEPS.map((step, i) => (
            <StepCard key={step.num} step={step} index={i} />
          ))}
        </div>
      </div>
    </section>
  )
}
