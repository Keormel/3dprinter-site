import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

export default function Preloader({ onComplete }: { onComplete: () => void }) {
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'reveal'>('loading')

  useEffect(() => {
    let frame: number
    let start = performance.now()
    const duration = 1800

    const tick = (now: number) => {
      const elapsed = now - start
      const p = Math.min(1, elapsed / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setProgress(eased)

      if (p < 1) {
        frame = requestAnimationFrame(tick)
      } else {
        setPhase('reveal')
        setTimeout(onComplete, 600)
      }
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [onComplete])

  return (
    <AnimatePresence>
      {phase !== 'reveal' ? null : null}
      <motion.div
        exit={{ clipPath: 'inset(0 0 100% 0)' }}
        transition={{ duration: 0.6, ease: [0.76, 0, 0.24, 1] }}
        className="fixed inset-0 z-[100] bg-obsidian flex flex-col items-center justify-center"
      >
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center"
        >
          <div className="font-[family-name:var(--font-mono)] text-amber tracking-[0.3em] text-lg uppercase mb-8">
            STRATUM
          </div>

          <div className="w-48 h-px bg-ash relative overflow-hidden">
            <motion.div
              className="absolute left-0 top-0 h-full bg-amber"
              style={{ width: `${progress * 100}%` }}
            />
          </div>

          <div className="mt-4 font-[family-name:var(--font-mono)] text-xs text-stone tracking-widest">
            {Math.round(progress * 100)}%
          </div>
        </motion.div>

        {Array.from({ length: 4 }, (_, i) => (
          <motion.div
            key={i}
            className="absolute border border-stone/20"
            style={{
              width: `${60 + i * 15}vmin`,
              height: `${60 + i * 15}vmin`,
              borderRadius: '50%',
            }}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{
              opacity: 0.15 - i * 0.03,
              scale: 1,
              rotate: i % 2 === 0 ? 360 : -360,
            }}
            transition={{
              opacity: { duration: 0.6, delay: i * 0.1 },
              scale: { duration: 0.6, delay: i * 0.1 },
              rotate: { duration: 20 + i * 5, repeat: Infinity, ease: 'linear' },
            }}
          />
        ))}
      </motion.div>
    </AnimatePresence>
  )
}
