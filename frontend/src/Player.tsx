import { useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.js'
import { api, type Song } from './api'
import { MixerEngine, type Loop, type StemSource } from './audio/MixerEngine'
import { formatTime } from './format'
import { Mixer } from './Mixer'
import {
  applyPreset,
  effectiveGain,
  initialStems,
  ORIGINAL_STEM,
  sortStems,
  type Preset,
  type StemsState,
} from './stems'

const MIN_RATE = 0.5
const MAX_RATE = 1
const RATE_STEP = 0.05
const MAX_SEMITONES = 6

type Props = {
  song: Song
}

type LoadState =
  | { kind: 'loading'; loaded: number; total: number }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

/**
 * Lecteur d'entraînement : pistes séparées mixables, boucle A-B, ralenti et transposition.
 *
 * La lecture passe par MixerEngine (toutes les pistes synchronisées). wavesurfer.js ne sert
 * qu'à afficher la forme d'onde du morceau original et à dessiner la boucle.
 */
export function Player({ song }: Props) {
  const separated = song.status === 'ready' && song.stems.length > 0
  // Clé texte : la liste des morceaux est rafraîchie régulièrement (nouveaux tableaux à chaque
  // fois), il ne faut recharger les pistes que si leur liste change vraiment.
  const stemsKey = separated ? song.stems.join(',') : ORIGINAL_STEM
  const stemNames = useMemo(() => sortStems(stemsKey.split(',')), [stemsKey])

  const containerRef = useRef<HTMLDivElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const loopRegionRef = useRef<Region | null>(null)
  const engineRef = useRef<MixerEngine | null>(null)

  const [engine, setEngine] = useState<MixerEngine | null>(null)
  const [load, setLoad] = useState<LoadState>({ kind: 'loading', loaded: 0, total: 1 })
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [rate, setRate] = useState(1)
  const [semitones, setSemitones] = useState(0)
  const [loopEnabled, setLoopEnabled] = useState(true)
  const [loop, setLoop] = useState<Loop | null>(null)
  const [stems, setStems] = useState<StemsState>(() => initialStems(stemNames))

  // Forme d'onde (affichage seulement), recréée à chaque changement de morceau.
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
    regions.on('region-clicked', (region, event) => {
      event.stopPropagation()
      const current = engineRef.current
      if (!current) return
      current.seek(region.start)
      void current.play().then(() => setPlaying(current.isPlaying))
    })
    // Clic sur la forme d'onde : on déplace la lecture du mixer.
    ws.on('interaction', (time) => engineRef.current?.seek(time))

    wavesurferRef.current = ws
    return () => {
      wavesurferRef.current = null
      loopRegionRef.current = null
      ws.destroy()
      setLoop(null)
    }
  }, [song.id])

  // Moteur audio : rechargé quand le morceau change ou quand les pistes deviennent disponibles.
  useEffect(() => {
    const sources: StemSource[] = stemNames.map((name) => ({
      name,
      url: name === ORIGINAL_STEM ? api.audioUrl(song.id) : api.stemUrl(song.id, name),
    }))
    const abort = new AbortController()
    let loaded: MixerEngine | null = null

    setLoad({ kind: 'loading', loaded: 0, total: sources.length })
    setStems(initialStems(stemNames))
    setPlaying(false)
    setCurrentTime(0)

    MixerEngine.load(sources, {
      signal: abort.signal,
      onProgress: (done, total) => setLoad({ kind: 'loading', loaded: done, total }),
    })
      .then((created) => {
        if (abort.signal.aborted) {
          void created.dispose()
          return
        }
        loaded = created
        created.onTime((time) => {
          setCurrentTime(time)
          wavesurferRef.current?.setTime(time)
        })
        created.onEnded(() => setPlaying(false))
        engineRef.current = created
        setEngine(created)
        setLoad({ kind: 'ready' })
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        setLoad({ kind: 'error', message: (error as Error).message })
      })

    return () => {
      abort.abort()
      engineRef.current = null
      setEngine(null)
      void loaded?.dispose()
    }
  }, [song.id, stemNames])

  // Synchronisation de l'état React vers le moteur.
  useEffect(() => {
    if (!engine) return
    for (const name of engine.stemNames) engine.setStemGain(name, effectiveGain(stems, name))
  }, [engine, stems])

  useEffect(() => engine?.setRate(rate), [engine, rate])
  useEffect(() => engine?.setSemitones(semitones), [engine, semitones])
  useEffect(() => engine?.setLoop(loopEnabled ? loop : null), [engine, loop, loopEnabled])

  const togglePlay = async () => {
    const current = engineRef.current
    if (!current) return
    await current.toggle()
    setPlaying(current.isPlaying)
  }

  const clearLoop = () => loopRegionRef.current?.remove()

  const changeRate = (delta: number) => {
    setRate((r) => Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, r + delta)) * 100) / 100)
  }

  const changeSemitones = (delta: number) => {
    setSemitones((s) => Math.min(MAX_SEMITONES, Math.max(-MAX_SEMITONES, s + delta)))
  }

  const changeStem = (name: string, change: Partial<StemsState[string]>) => {
    setStems((prev) => ({ ...prev, [name]: { ...prev[name], ...change } }))
  }

  const preset = (value: Preset) => setStems(applyPreset(stemNames, value))

  // Raccourcis clavier, pensés pour être utilisés avec la guitare dans les mains.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return

      const digit = Number(event.key)
      if (Number.isInteger(digit) && digit >= 1 && digit <= stemNames.length) {
        const name = stemNames[digit - 1]
        changeStem(name, { enabled: !stems[name]?.enabled })
        return
      }
      switch (event.key) {
        case ' ':
          event.preventDefault()
          void togglePlay()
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

  const ready = load.kind === 'ready' && engine !== null

  return (
    <>
      <section className="player">
        <header className="player-header">
          <h2>{song.title}</h2>
          {song.artist && <p className="muted">{song.artist}</p>}
        </header>

        <div className="waveform" ref={containerRef} />

        {load.kind === 'loading' && (
          <p className="muted">
            Chargement des pistes… {load.loaded}/{load.total}
          </p>
        )}
        {load.kind === 'error' && <p className="error">{load.message}</p>}

        <div className="controls">
          <button className="primary" onClick={() => void togglePlay()} disabled={!ready}>
            {playing ? '⏸ Pause' : '▶ Lecture'}
          </button>
          <span className="time">
            {formatTime(currentTime)} / {formatTime(engine?.duration ?? song.duration_s)}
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

          <span className="transpose">
            Transposition
            <button onClick={() => changeSemitones(-1)} aria-label="Descendre d'un demi-ton">
              −
            </button>
            <span className="semitones">{semitones > 0 ? `+${semitones}` : semitones}</span>
            <button onClick={() => changeSemitones(1)} aria-label="Monter d'un demi-ton">
              +
            </button>
          </span>
        </div>

        <div className="controls">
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
          <kbd>1</kbd>…<kbd>{stemNames.length}</kbd> activer/couper une piste · <kbd>L</kbd> boucle
          on/off · <kbd>Échap</kbd> supprimer la boucle
        </p>
      </section>

      <Mixer
        names={stemNames}
        stems={stems}
        onChange={changeStem}
        onPreset={preset}
        separated={separated}
      />
    </>
  )
}
