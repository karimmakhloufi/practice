import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { api, type Song } from './api'
import { MixerEngine, type CountIn, type StemSource } from './audio/MixerEngine'
import { formatTime } from './format'
import { Mixer } from './Mixer'
import { useTapTempo, type BpmChange } from './bpm'
import { Tempo } from './Tempo'
import {
  effectiveGain,
  initialStems,
  ORIGINAL_STEM,
  sortStems,
  type StemsState,
} from './stems'

const MIN_RATE = 0.5
const MAX_RATE = 1
const RATE_STEP = 0.05
const MAX_SEMITONES = 6
const BPM_SAVE_DELAY_MS = 600

type CountInSettings = { enabled: boolean; beats: number }
const COUNT_IN_KEY = 'practice.countIn'
const COUNT_IN_CHOICES = [4, 8]

function loadCountInSettings(): CountInSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(COUNT_IN_KEY) ?? 'null')
    if (typeof saved?.enabled === 'boolean' && COUNT_IN_CHOICES.includes(saved?.beats)) return saved
  } catch {
    // Valeur illisible : réglages par défaut.
  }
  return { enabled: false, beats: 4 }
}

type Props = {
  song: Song
  /** Appelé quand le morceau est modifié sur le serveur (tempo réglé, analyse relancée…). */
  onSongUpdate: (song: Song) => void
}

type LoadState =
  | { kind: 'loading'; loaded: number; total: number }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

/**
 * Lecteur d'entraînement : pistes séparées mixables, ralenti et transposition.
 *
 * La lecture passe par MixerEngine (toutes les pistes synchronisées). wavesurfer.js ne sert
 * qu'à afficher la forme d'onde du morceau original et à se déplacer dans le morceau.
 */
export function Player({ song, onSongUpdate }: Props) {
  const separated = song.status === 'ready' && song.stems.length > 0
  // Clé texte : la liste des morceaux est rafraîchie régulièrement (nouveaux tableaux à chaque
  // fois), il ne faut recharger les pistes que si leur liste change vraiment.
  const stemsKey = separated ? song.stems.join(',') : ORIGINAL_STEM
  const stemNames = useMemo(() => sortStems(stemsKey.split(',')), [stemsKey])

  const containerRef = useRef<HTMLDivElement>(null)
  const wavesurferRef = useRef<WaveSurfer | null>(null)
  const engineRef = useRef<MixerEngine | null>(null)

  const [engine, setEngine] = useState<MixerEngine | null>(null)
  const [load, setLoad] = useState<LoadState>({ kind: 'loading', loaded: 0, total: 1 })
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [rate, setRate] = useState(1)
  const [semitones, setSemitones] = useState(0)
  const [stems, setStems] = useState<StemsState>(() => initialStems(stemNames))
  const [bpm, setBpm] = useState<number | null>(song.bpm)
  const [countIn, setCountIn] = useState<CountInSettings>(loadCountInSettings)
  const [countBeat, setCountBeat] = useState<number | null>(null)
  const saveBpmTimer = useRef<number | undefined>(undefined)

  // Tempo venant du serveur (changement de morceau, fin de la détection).
  useEffect(() => {
    setBpm(song.bpm)
  }, [song.id, song.bpm])

  useEffect(() => {
    localStorage.setItem(COUNT_IN_KEY, JSON.stringify(countIn))
  }, [countIn])

  // Valeur à enregistrer sur le serveur (null : retour au tempo détecté).
  const pendingBpm = useRef<number | null>(null)

  /** L'enregistrement attend la fin des clics successifs. */
  const changeBpm = (change: BpmChange) => {
    if (typeof change === 'function') {
      setBpm((current) => {
        const next = current === null ? null : change(current)
        pendingBpm.current = next
        return next
      })
    } else {
      setBpm(change ?? song.bpm_detected)
      pendingBpm.current = change
    }
    window.clearTimeout(saveBpmTimer.current)
    const songId = song.id
    saveBpmTimer.current = window.setTimeout(() => {
      api.setBpm(songId, pendingBpm.current).then(onSongUpdate, () => {
        // Échec de l'enregistrement : le tempo reste utilisable localement.
      })
    }, BPM_SAVE_DELAY_MS)
  }
  const tap = useTapTempo(changeBpm)

  const analyze = useCallback(() => {
    api.analyzeSong(song.id).then(onSongUpdate, () => {})
  }, [song.id, onSongUpdate])

  // Morceau jamais analysé (importé avant la détection automatique) : on lance l'analyse tout seul.
  const neverAnalyzed = song.tempo_status === 'none'
  useEffect(() => {
    if (neverAnalyzed) analyze()
  }, [neverAnalyzed, analyze])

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
    // Clic sur la forme d'onde : on déplace la lecture du mixer.
    ws.on('interaction', (time) => engineRef.current?.seek(time))

    wavesurferRef.current = ws
    return () => {
      wavesurferRef.current = null
      ws.destroy()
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
    setCountBeat(null)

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
        created.onCountIn(setCountBeat)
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

  const togglePlay = async () => {
    const current = engineRef.current
    if (!current) return
    const settings: CountIn | undefined =
      countIn.enabled && bpm !== null
        ? { beats: countIn.beats, bpm, beatOffset: song.beat_offset ?? 0 }
        : undefined
    await current.toggle(settings)
    setPlaying(current.isPlaying)
  }

  const changeRate = (delta: number) => {
    setRate((r) => Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, r + delta)) * 100) / 100)
  }

  const changeSemitones = (delta: number) => {
    setSemitones((s) => Math.min(MAX_SEMITONES, Math.max(-MAX_SEMITONES, s + delta)))
  }

  const changeStem = (name: string, change: Partial<StemsState[string]>) => {
    setStems((prev) => ({ ...prev, [name]: { ...prev[name], ...change } }))
  }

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
        case 't':
        case 'T':
          tap()
          break
        case 'c':
        case 'C':
          setCountIn((c) => ({ ...c, enabled: !c.enabled }))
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
            {countBeat !== null ? `Décompte ${countBeat}` : playing ? '⏸ Pause' : '▶ Lecture'}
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
          <Tempo
            bpm={bpm}
            detected={song.bpm_detected}
            status={song.tempo_status}
            rate={rate}
            onChange={changeBpm}
            onAnalyze={analyze}
            onTap={tap}
          />

          <span className="count-in">
            <label className="checkbox" title={bpm === null ? 'Il faut un tempo' : undefined}>
              <input
                type="checkbox"
                checked={countIn.enabled}
                disabled={bpm === null}
                onChange={(e) => setCountIn((c) => ({ ...c, enabled: e.target.checked }))}
              />
              Décompte
            </label>
            <select
              value={countIn.beats}
              disabled={bpm === null || !countIn.enabled}
              onChange={(e) => setCountIn((c) => ({ ...c, beats: Number(e.target.value) }))}
              aria-label="Nombre de temps du décompte"
            >
              {COUNT_IN_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n} temps
                </option>
              ))}
            </select>
          </span>
        </div>

        <p className="shortcuts muted">
          Raccourcis : <kbd>Espace</kbd> lecture/pause · <kbd>+</kbd> <kbd>-</kbd> vitesse ·{' '}
          <kbd>1</kbd>…<kbd>{stemNames.length}</kbd> activer/couper une piste · <kbd>T</kbd> tap
          tempo · <kbd>C</kbd> décompte on/off
        </p>
      </section>

      <Mixer
        names={stemNames}
        stems={stems}
        onChange={changeStem}
      />
    </>
  )
}
