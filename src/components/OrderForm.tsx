import { useState, useCallback, useRef } from 'react'
import { motion, useInView, AnimatePresence } from 'framer-motion'
import {
  Upload, FileCheck, AlertCircle, X, Minus, Plus,
  Loader2, CheckCircle2,
} from 'lucide-react'

type UploadState = 'idle' | 'dragging' | 'uploading' | 'success' | 'error'

interface OrderConfig {
  material: string
  color: string
  quantity: number
  comment: string
}

const MATERIALS = [
  { id: 'pla', name: 'PLA' },
  { id: 'petg', name: 'PETG' },
  { id: 'abs', name: 'ABS' },
]

const COLORS = [
  { id: 'white', hex: '#f0f0f2', name: 'Белый' },
  { id: 'black', hex: '#1a1a1e', name: 'Чёрный' },
  { id: 'gray', hex: '#6b6b78', name: 'Серый' },
  { id: 'red', hex: '#c95d3a', name: 'Красный' },
  { id: 'orange', hex: '#e8a634', name: 'Оранжевый' },
  { id: 'blue', hex: '#3b82f6', name: 'Синий' },
  { id: 'green', hex: '#2dd4a8', name: 'Зелёный' },
  { id: 'natural', hex: '#d4c5a9', name: 'Натуральный' },
]

export default function OrderForm() {
  const [uploadState, setUploadState] = useState<UploadState>('idle')
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileSize, setFileSize] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState(false)

  const [config, setConfig] = useState<OrderConfig>({
    material: 'pla',
    color: 'white',
    quantity: 1,
    comment: '',
  })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const sectionRef = useRef(null)
  const inView = useInView(sectionRef, { once: true, margin: '-100px' })

  const ACCEPTED = '.stl,.obj,.3mf,.step,.stp'

  const handleFile = useCallback((file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase()
    const valid = ['stl', 'obj', '3mf', 'step', 'stp']
    if (!ext || !valid.includes(ext)) {
      setUploadState('error')
      setErrors((e) => ({ ...e, file: `Неподдерживаемый формат (.${ext}). Используйте STL, OBJ, 3MF или STEP.` }))
      return
    }
    if (file.size > 150 * 1024 * 1024) {
      setUploadState('error')
      setErrors((e) => ({ ...e, file: 'Файл превышает лимит 150МБ.' }))
      return
    }

    setErrors((e) => { const { file: _, ...rest } = e; return rest })
    setUploadState('uploading')
    setFileName(file.name)
    setFileSize(file.size)

    setTimeout(() => setUploadState('success'), 1500)
  }, [])

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setUploadState('idle')
    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }, [handleFile])

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setUploadState('dragging')
  }, [])

  const onDragLeave = useCallback(() => {
    setUploadState('idle')
  }, [])

  const onFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
  }, [handleFile])

  const removeFile = () => {
    setUploadState('idle')
    setFileName(null)
    setFileSize(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const validate = (): boolean => {
    const errs: Record<string, string> = {}
    if (uploadState !== 'success') errs.file = 'Пожалуйста, загрузите файл 3D-модели.'
    if (config.quantity < 1) errs.quantity = 'Минимальное количество — 1.'
    if (config.quantity > 100) errs.quantity = 'Максимальное количество — 100.'
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  const handleSubmit = () => {
    if (!validate()) return
    setSubmitted(true)
  }

  if (submitted) {
    return (
      <section id="order" className="relative py-24 md:py-32">
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />
        <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <CheckCircle2 size={64} className="text-teal mx-auto mb-6" />
            <h2 className="font-[family-name:var(--font-display)] text-3xl md:text-4xl font-bold text-ivory">
              Заявка отправлена
            </h2>
            <p className="mt-4 text-fog max-w-md mx-auto">
              Мы получили вашу заявку на печать <span className="text-amber">{fileName}</span>.
              Наш специалист свяжется с вами для расчёта стоимости и уточнения деталей.
            </p>
            <p className="mt-2 font-[family-name:var(--font-mono)] text-xs text-stone tracking-wider">
              ДЕМО-РЕЖИМ — Реальная заявка не была отправлена
            </p>
            <button
              onClick={() => { setSubmitted(false); removeFile() }}
              className="mt-8 px-8 py-3 border border-stone text-mist font-[family-name:var(--font-mono)] text-sm tracking-wider uppercase hover:border-amber hover:text-amber transition-all duration-300"
            >
              Новая заявка
            </button>
          </motion.div>
        </div>
      </section>
    )
  }

  return (
    <section id="order" className="relative py-24 md:py-32 overflow-hidden" ref={sectionRef}>
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-stone to-transparent" />

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0 }}
          animate={inView ? { opacity: 1 } : {}}
          className="mb-16"
        >
          <span className="font-[family-name:var(--font-mono)] text-amber text-xs tracking-[0.3em] uppercase">
            Оформление заказа
          </span>
          <h2 className="mt-4 font-[family-name:var(--font-display)] text-4xl md:text-5xl lg:text-6xl font-bold text-ivory">
            Создайте <span className="text-amber">заявку</span>
          </h2>
        </motion.div>

        <div className="grid lg:grid-cols-[1.2fr,0.8fr] gap-8 lg:gap-16">
          <div className="space-y-8">
            {/* File Upload */}
            <div>
              <label className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase block mb-3">
                Файл 3D-модели
              </label>
              <div
                onDrop={onDrop}
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onClick={() => uploadState !== 'success' && fileInputRef.current?.click()}
                className={`relative border-2 border-dashed p-8 md:p-12 text-center cursor-pointer transition-all duration-300 ${
                  uploadState === 'dragging'
                    ? 'border-amber bg-amber/5'
                    : uploadState === 'error'
                    ? 'border-ember/50 bg-ember/5'
                    : uploadState === 'success'
                    ? 'border-teal/50 bg-teal/5 cursor-default'
                    : 'border-stone hover:border-fog'
                }`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click() }}
                aria-label="Загрузить файл 3D-модели"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED}
                  onChange={onFileSelect}
                  className="hidden"
                />

                <AnimatePresence mode="wait">
                  {uploadState === 'uploading' ? (
                    <motion.div
                      key="uploading"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex flex-col items-center gap-3"
                    >
                      <Loader2 size={32} className="text-amber animate-spin" />
                      <span className="text-fog text-sm">Анализ модели...</span>
                    </motion.div>
                  ) : uploadState === 'success' ? (
                    <motion.div
                      key="success"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <FileCheck size={24} className="text-teal" />
                        <div className="text-left">
                          <p className="text-ivory text-sm font-medium">{fileName}</p>
                          <p className="text-fog text-xs font-[family-name:var(--font-mono)]">
                            {fileSize ? `${(fileSize / 1024).toFixed(1)} КБ` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); removeFile() }}
                        className="p-1.5 text-fog hover:text-ember transition-colors"
                        aria-label="Удалить файл"
                      >
                        <X size={18} />
                      </button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="idle"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex flex-col items-center gap-3"
                    >
                      <Upload size={32} className={uploadState === 'dragging' ? 'text-amber' : 'text-fog'} />
                      <div>
                        <p className="text-mist text-sm">
                          <span className="text-amber">Нажмите для загрузки</span> или перетащите файл
                        </p>
                        <p className="text-fog text-xs mt-1 font-[family-name:var(--font-mono)]">
                          STL, OBJ, 3MF, STEP · Макс. 150МБ
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              {errors.file && (
                <motion.p
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mt-2 text-ember text-xs flex items-center gap-1"
                >
                  <AlertCircle size={12} /> {errors.file}
                </motion.p>
              )}
            </div>

            {/* Material */}
            <div>
              <label className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase block mb-3">
                Материал
              </label>
              <div className="grid grid-cols-3 gap-2">
                {MATERIALS.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setConfig((c) => ({ ...c, material: m.id }))}
                    className={`p-4 border text-center transition-all duration-200 ${
                      config.material === m.id
                        ? 'border-amber bg-amber/5 text-amber'
                        : 'border-stone text-fog hover:border-fog hover:text-mist'
                    }`}
                  >
                    <span className="font-[family-name:var(--font-mono)] text-sm font-semibold block">{m.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Color */}
            <div>
              <label className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase block mb-3">
                Цвет — <span className="text-mist">{COLORS.find((c) => c.id === config.color)?.name}</span>
              </label>
              <div className="flex flex-wrap gap-3">
                {COLORS.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setConfig((cfg) => ({ ...cfg, color: c.id }))}
                    className={`w-10 h-10 border-2 transition-all duration-200 ${
                      config.color === c.id ? 'border-amber scale-110' : 'border-stone hover:border-fog'
                    }`}
                    style={{ backgroundColor: c.hex }}
                    aria-label={c.name}
                    title={c.name}
                  />
                ))}
              </div>
            </div>

            {/* Quantity */}
            <div>
              <label className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase block mb-3">
                Количество
              </label>
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setConfig((c) => ({ ...c, quantity: Math.max(1, c.quantity - 1) }))}
                  className="w-12 h-12 border border-stone flex items-center justify-center text-fog hover:border-amber hover:text-amber transition-colors"
                  aria-label="Уменьшить"
                >
                  <Minus size={18} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={config.quantity}
                  onChange={(e) => {
                    const v = parseInt(e.target.value) || 1
                    setConfig((c) => ({ ...c, quantity: Math.max(1, Math.min(100, v)) }))
                  }}
                  className="w-20 h-12 bg-transparent border border-stone text-center text-ivory font-[family-name:var(--font-mono)] text-lg focus:border-amber focus:outline-none transition-colors"
                />
                <button
                  onClick={() => setConfig((c) => ({ ...c, quantity: Math.min(100, c.quantity + 1) }))}
                  className="w-12 h-12 border border-stone flex items-center justify-center text-fog hover:border-amber hover:text-amber transition-colors"
                  aria-label="Увеличить"
                >
                  <Plus size={18} />
                </button>
              </div>
              {errors.quantity && (
                <p className="mt-2 text-ember text-xs flex items-center gap-1">
                  <AlertCircle size={12} /> {errors.quantity}
                </p>
              )}
            </div>

            {/* Comment */}
            <div>
              <label className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-wider uppercase block mb-3">
                Комментарий <span className="text-stone">(необязательно)</span>
              </label>
              <textarea
                value={config.comment}
                onChange={(e) => setConfig((c) => ({ ...c, comment: e.target.value }))}
                placeholder="Особые требования, предпочтительная ориентация, пожелания по постобработке..."
                rows={3}
                className="w-full bg-transparent border border-stone p-4 text-ivory text-sm placeholder-stone focus:border-amber focus:outline-none transition-colors resize-none"
              />
            </div>
          </div>

          {/* Summary Sidebar */}
          <div className="lg:sticky lg:top-28 lg:self-start">
            <motion.div
              initial={{ opacity: 0, x: 30 }}
              animate={inView ? { opacity: 1, x: 0 } : {}}
              transition={{ delay: 0.3, duration: 0.6 }}
              className="bg-graphite border border-stone/50 p-6 md:p-8"
            >
              <h3 className="font-[family-name:var(--font-mono)] text-xs text-fog tracking-[0.2em] uppercase mb-6">
                Ваша заявка
              </h3>

              <div className="space-y-4 mb-8">
                <div className="flex justify-between text-sm">
                  <span className="text-fog">Файл</span>
                  <span className="text-ivory font-[family-name:var(--font-mono)] truncate ml-4 max-w-[200px]">
                    {fileName || '—'}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-fog">Материал</span>
                  <span className="text-ivory font-[family-name:var(--font-mono)]">
                    {MATERIALS.find((m) => m.id === config.material)?.name}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-fog">Цвет</span>
                  <span className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 border border-stone/50"
                      style={{ backgroundColor: COLORS.find((c) => c.id === config.color)?.hex }}
                    />
                    <span className="text-ivory font-[family-name:var(--font-mono)] text-sm">
                      {COLORS.find((c) => c.id === config.color)?.name}
                    </span>
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-fog">Количество</span>
                  <span className="text-ivory font-[family-name:var(--font-mono)]">{config.quantity}</span>
                </div>
              </div>

              <div className="border-t border-stone pt-6 mb-8">
                <p className="text-fog text-sm leading-relaxed">
                  Стоимость будет рассчитана нашим специалистом после анализа вашей модели. Мы свяжемся с вами в течение 24 часов.
                </p>
              </div>

              <button
                onClick={handleSubmit}
                className="w-full group relative py-4 bg-amber text-obsidian font-[family-name:var(--font-mono)] text-sm font-semibold tracking-wider uppercase overflow-hidden"
              >
                <span className="relative z-10">Отправить заявку</span>
                <span className="absolute inset-0 bg-copper transform -translate-x-full group-hover:translate-x-0 transition-transform duration-500 ease-out" />
              </button>

              <p className="mt-4 text-center font-[family-name:var(--font-mono)] text-xs text-stone">
                Демо-режим · Оплата не требуется
              </p>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  )
}
