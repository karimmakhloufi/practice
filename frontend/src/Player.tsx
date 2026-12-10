import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.js'
import { api, type Song } from './api'
import { formatTime } from './format'

const MIN_RATE = 0.5
const MAX_RATE = 1
const RATE_STEP = 0.05

type Props = {
  song: Song
}

/**
 * Lecteur d'entraînement : forme d'onde, boucle A-B et ralenti sans changer la hauteur.
 *
 * - Glisser sur la forme d'onde crée la boucle (une seule à la fois).
 * - Espace : lecture / pause. + et - : vitesse. L : activer la boucle. Échap : supprimer la boucle.
 */
export function Player({ song }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const loopRegionRef = useRef<Region | null>(null)
  const loopEnabledRef = useRef(true)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const [loopEnabled, setLoopEnabled] = useState(true)
  const [loop, setLoop] = useState<{ start: number; end: number } | null>(null)

  // Création de la forme d'onde à chaque changement de morceau.
  useEffect(() => {
    if (!containerRef.current) return

    const ws = WaveSurfer.create({
      container: containerRef.current,
      url: api.audioUrl(song.id),
      height: 140,
      waveColor: '#8b93a7',
      progressColor: '#e8a33d',
      cursorColor: '#f4f4f5',
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
    })
    const regions = ws.registerPlugin(RegionsPlugin.create())
    regions.enableDragSelection({ color: 'rgba(232, 163, 61, 0.25)' })

    // Région dans laquelle la lecture est entrée : on ne boucle que si on y est entré en jouant,
    // pas quand on clique ailleurs sur la forme d'onde.
    let activeRegion: Region | null = null

    const syncLoop = (region: Region | null) => {
      loopRegionRef.current = region
      setLoop(region ? { start: region.start, end: region.end } : null)
    }

    regions.on('region-created', (region) => {
      for (const other of regions.getRegions()) {
        if (other !== region) other.remove()
      }
      syncLoop(region)
    })
    regions.on('region-updated', (region) => syncLoop(region))
    regions.on('region-removed', (region) => {
      if (loopRegionRef.current === region) syncLoop(null)
    })
    regions.on('region-in', (region) => {
      activeRegion = region
    })
    regions.on('region-out', (region) => {
      if (loopEnabledRef.current && activeRegion === region) region.play()
    })
    regions.on('region-clicked', (region, event) => {
      event.stopPropagation()
      activeRegion = region
      region.play()
    })

    ws.on('interaction', () => {
      activeRegion = null
    })
    ws.on('ready', (seconds) => {
      setDuration(seconds)
      setReady(true)
    })
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    ws.on('timeupdate', (time) => setCurrentTime(time))

    wavesurferRef.current = ws
    return () => {
      wavesurferRef.current = null
      loopRegionRef.current = null
      ws.destroy()
      setReady(false)
      setPlaying(false)
      setCurrentTime(0)
      setLoop(null)
    }
  }, [song.id])

  // Vitesse : preservePitch = true pour ralentir sans changer la hauteur.
  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(rate, true)
  }, [rate, ready])

  useEffect(() => {
    loopEnabledRef.current = loopEnabled
  }, [loopEnabled])

  const togglePlay = () => {
    const ws = wavesurferRef.current
    if (!ws) return
    const region = loopRegionRef.current
    // Si une boucle est active et qu'on est en dehors, on repart du début de la boucle.
    if (!ws.isPlaying() && region && loopEnabledRef.current) {
      const t = ws.getCurrentTime()
      if (t < region.start || t >= region.end) {
        region.play()
        return
      }
    }
    void ws.playPause()
  }

  const clearLoop = () => {
    loopRegionRef.current?.remove()
  }

  const changeRate = (delta: number) => {
    setRate((r) => Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, r + delta)) * 100) / 100)
  }

  // Raccourcis clavier, pensés pour être utilisés avec la guitare dans les mains.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      switch (event.key) {
        case ' ':
          event.preventDefault()
          togglePlay()
          break
        case '+':
        case '=':
          changeRate(RATE_STEP)
          break
        case '-':
          changeRate(-RATE_STEP)
          break
        case 'l':
        case 'L':
          setLoopEnabled((v) => !v)
          break
        case 'Escape':
          clearLoop()
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <section className="player">
      <header className="player-header">
        <h2>{song.title}</h2>
        {song.artist && <p className="muted">{song.artist}</p>}
      </header>

      <div className="waveform" ref={containerRef} />
      {!ready && <p className="muted">Chargement de la forme d'onde…</p>}

      <div className="controls">
        <button className="primary" onClick={togglePlay} disabled={!ready}>
          {playing ? '⏸ Pause' : '▶ Lecture'}
        </button>
        <span className="time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>

        <label className="rate">
          Vitesse {Math.round(rate * 100)} %
          <input
            type="range"
            min={MIN_RATE}
            max={MAX_RATE}
            step={RATE_STEP}
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
          />
        </label>

        <label className="checkbox">
          <input
            type="checkbox"
            checked={loopEnabled}
            onChange={(e) => setLoopEnabled(e.target.checked)}
          />
          Boucle
        </label>
        {loop ? (
          <span className="loop-info">
            {formatTime(loop.start)} → {formatTime(loop.end)}
            <button onClick={clearLoop}>Supprimer</button>
          </span>
        ) : (
          <span className="muted">Glisse sur la forme d'onde pour créer une boucle</span>
        )}
      </div>

      <p className="shortcuts muted">
        Raccourcis : <kbd>Espace</kbd> lecture/pause · <kbd>+</kbd> <kbd>-</kbd> vitesse ·{' '}
        <kbd>L</kbd> boucle on/off · <kbd>Échap</kbd> supprimer la boucle
      </p>
    </section>
  )
}
