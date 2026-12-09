import { Suspense, lazy, useState, useCallback } from 'react'
import { AnimatePresence } from 'framer-motion'
import Navigation from './components/Navigation'
import Hero from './components/Hero'
import Footer from './components/Footer'
import Marquee from './components/Marquee'
import Stats from './components/Stats'
import Preloader from './components/Preloader'
import CustomCursor from './components/CustomCursor'
import NoiseOverlay from './components/NoiseOverlay'

const Process = lazy(() => import('./components/Process'))
const Materials = lazy(() => import('./components/Materials'))
const Gallery = lazy(() => import('./components/Gallery'))
const OrderForm = lazy(() => import('./components/OrderForm'))
const FinalCTA = lazy(() => import('./components/FinalCTA'))

function SectionFallback() {
  return <div className="min-h-[50vh]" />
}

export default function App() {
  const [loaded, setLoaded] = useState(false)

  const onPreloaderComplete = useCallback(() => {
    setLoaded(true)
  }, [])

  return (
    <>
      <CustomCursor />
      <NoiseOverlay />

      <AnimatePresence>
        {!loaded && <Preloader onComplete={onPreloaderComplete} />}
      </AnimatePresence>

      <Navigation />
      <main>
        <Hero />
        <Marquee />
        <Suspense fallback={<SectionFallback />}>
          <Process />
        </Suspense>
        <Suspense fallback={<SectionFallback />}>
          <Materials />
        </Suspense>
        <Suspense fallback={<SectionFallback />}>
          <Gallery />
        </Suspense>
        <Stats />
        <Suspense fallback={<SectionFallback />}>
          <OrderForm />
        </Suspense>
        <Suspense fallback={<SectionFallback />}>
          <FinalCTA />
        </Suspense>
      </main>
      <Footer />
    </>
  )
}
