import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { api, type Section, type Song } from './api'
import {
  doubleGrid,
  downbeatAt,
  fixedGrid,
  halveGrid,
  nearestDownbeatTime,
  sameGrid,
  shiftGrid,
  type BeatGrid,
} from './beats'
import { MixerEngine, type CountIn, type StemSource } from './audio/MixerEngine'
import { formatTime } from './format'
import { Mixer, type MetronomeSettings } from './Mixer'
import { useTapTempo } from './bpm'
import { Tempo } from './Tempo'
import { BeatGridControls, BeatGridOverlay, FINE_NUDGE_S, NUDGE_S, ZOOM_LEVELS } from './BeatGrid'
import { SectionMarkers, Sections } from './Sections'
import { Lyrics } from './Lyrics'
import { followGrid, nextSectionName, sectionStartingAt, sortSections } from './sectionList'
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
const GRID_SAVE_DELAY_MS = 600

/** Décompte d'une ou deux mesures, à la signature du morceau. */
type CountInSettings = { enabled: boolean; bars: number }
const COUNT_IN_KEY = 'practice.countIn'
const COUNT_IN_CHOICES = [1, 2]

const METRONOME_KEY = 'practice.metronome'

function loadMetronomeSettings(): MetronomeSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(METRONOME_KEY) ?? 'null')
    if (typeof saved?.enabled === 'boolean' && typeof saved?.volume === 'number') {
      return { enabled: saved.enabled, volume: saved.volume, withDrums: saved.withDrums === true }
    }
  } catch {
    // Valeur illisible : réglages par défaut.
  }
  return { enabled: false, volume: 1, withDrums: false }
}

function loadCountInSettings(): CountInSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(COUNT_IN_KEY) ?? 'null')
    if (typeof saved?.enabled !== 'boolean') throw new Error()
    if (COUNT_IN_CHOICES.includes(saved.bars)) return { enabled: saved.enabled, bars: saved.bars }
    // Ancien réglage en temps (4 ou 8, en 4/4).
    if (saved.beats === 4 || saved.beats === 8) return { enabled: saved.enabled, bars: saved.beats / 4 }
  } catch {
    // Valeur illisible : réglages par défaut.
  }
  return { enabled: false, bars: 1 }
}

function songGrid(beats: number[] | null, downbeats: number[] | null, beatsPerBar: number): BeatGrid | null {
  return beats && downbeats ? { beats, downbeats, beatsPerBar } : null
}

/**
 * Clé texte d'une grille venant du serveur : la liste des morceaux est rafraîchie régulièrement,
 * avec de nouveaux tableaux à chaque fois. La grille n'est relue que si son contenu change.
 */
const gridKey = (beats: number[] | null, downbeats: number[] | null, beatsPerBar: number) =>
  JSON.stringify([beats, downbeats, beatsPerBar])
const parseGridKey = (key: string) => songGrid(...(JSON.parse(key) as [number[] | null, number[] | null, number]))

type Props = {
  song: Song
  /** Appelé quand le morceau est modifié sur le serveur (tempo réglé, analyse relancée…). */
  onSongUpdate: (song: Song) => void
  /**
   * Lecture automatique depuis le début, avec décompte s'il y a une grille (setlist) : chaque
   * nouvelle valeur lance une lecture, dès que les pistes sont chargées.
   */
  autoPlay?: number
  /** Appelé quand la lecture arrive à la fin du morceau. */
  onEnded?: () => void
  /** État de la séparation des pistes, affiché avec les pistes tant qu'elle n'est pas finie. */
  separation?: ReactNode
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
export function Player({ song, onSongUpdate, autoPlay, onEnded, separation }: Props) {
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
  // Mixer : repart du dernier réglage du morceau, enregistré à la fin des réglages.
  // stemsRef suit l'état sans attendre le rendu (touches enchaînées).
  const [stems, setStemsState] = useState<StemsState>(() => initialStems(stemNames, song.mix))
  const stemsRef = useRef(stems)
  const setStems = (next: StemsState) => {
    stemsRef.current = next
    setStemsState(next)
  }
  const songMix = useRef(song.mix)
  const saveMixTimer = useRef<number | undefined>(undefined)
  const onEndedRef = useRef(onEnded)
  useEffect(() => {
    songMix.current = song.mix
    onEndedRef.current = onEnded
  })
  const [countIn, setCountIn] = useState<CountInSettings>(loadCountInSettings)
  const [countBeat, setCountBeat] = useState<number | null>(null)
  const [metronome, setMetronome] = useState<MetronomeSettings>(loadMetronomeSettings)
  // Grille des temps. gridRef suit l'état sans attendre le rendu : des réglages rapprochés
  // (touche maintenue) s'appliquent chacun à la grille laissée par le précédent.
  const [grid, setGridState] = useState<BeatGrid | null>(() =>
    songGrid(song.beats, song.downbeats, song.beats_per_bar),
  )
  const gridRef = useRef(grid)
  const saveGridTimer = useRef<number | undefined>(undefined)
  // Grille en attente d'enregistrement (null : retour à la grille détectée).
  const pendingGrid = useRef<BeatGrid | null>(null)
  const setGrid = (next: BeatGrid | null) => {
    gridRef.current = next
    setGridState(next)
  }
  const detectedKey = gridKey(song.beats_detected, song.downbeats_detected, song.beats_per_bar)
  const detectedGrid = useMemo(() => parseGridKey(detectedKey), [detectedKey])

  // Sections, modifiées localement tout de suite puis enregistrées. Celles du serveur ne sont
  // reprises qu'en l'absence d'enregistrement en cours (sa réponse les ramènerait en arrière).
  // sectionsRef suit l'état sans attendre le rendu, comme gridRef. sectionsFollowed : les
  // sections ont suivi un réglage de la grille, et partiront avec son enregistrement.
  const [sections, setSectionsState] = useState<Section[]>(song.sections)
  const sectionsRef = useRef(sections)
  const setSections = (next: Section[]) => {
    sectionsRef.current = next
    setSectionsState(next)
  }
  const savingSections = useRef(0)
  const sectionsFollowed = useRef(false)
  const sectionsKey = JSON.stringify(song.sections)
  useEffect(() => {
    if (savingSections.current === 0 && saveGridTimer.current === undefined) {
      setSections(JSON.parse(sectionsKey) as Section[])
    }
  }, [song.id, sectionsKey])

  /** Enregistre des réglages, en signalant un enregistrement de sections en cours s'il y en a. */
  const saveSong = (change: Parameters<typeof api.updateSong>[1]) => {
    const withSections = change.sections !== undefined
    if (withSections) savingSections.current++
    api
      .updateSong(song.id, change)
      .then(onSongUpdate, () => {
        // Échec de l'enregistrement : les réglages restent utilisables localement.
      })
      .finally(() => {
        if (withSections) savingSections.current--
      })
  }

  /** Sections qui ont suivi la grille, à joindre à l'enregistrement (puis oubliées). */
  const followedSections = () => {
    if (!sectionsFollowed.current) return {}
    sectionsFollowed.current = false
    return { sections: sectionsRef.current }
  }

  // Forme d'onde : élément qui la porte (pour la grille), durée, échelle et niveau de zoom.
  const [waveWrapper, setWaveWrapper] = useState<HTMLElement | null>(null)
  const [waveDuration, setWaveDuration] = useState(0)
  const [pxPerSec, setPxPerSec] = useState(0)
  const [zoom, setZoom] = useState(0)

  // Grille venant du serveur (changement de morceau, fin de la détection), sauf réglage en
  // attente d'enregistrement : la réponse d'un enregistrement précédent la ramènerait en arrière.
  const serverKey = gridKey(song.beats, song.downbeats, song.beats_per_bar)
  useEffect(() => {
    if (saveGridTimer.current === undefined) setGrid(parseGridKey(serverKey))
  }, [song.id, serverKey])

  useEffect(() => {
    localStorage.setItem(COUNT_IN_KEY, JSON.stringify(countIn))
  }, [countIn])

  useEffect(() => {
    localStorage.setItem(METRONOME_KEY, JSON.stringify(metronome))
  }, [metronome])

  /**
   * Règle la grille : fonction de la grille courante, ou null pour revenir à la grille détectée.
   * L'enregistrement attend la fin des réglages successifs.
   */
  const changeGrid = (change: ((current: BeatGrid) => BeatGrid) | null) => {
    const current = gridRef.current
    if (change !== null && current === null) return
    const next = change === null ? detectedGrid : change(current!)
    // Revenir à la grille détectée s'enregistre comme tel : une nouvelle analyse la remplacera.
    const saved = change === null || sameGrid(next, detectedGrid) ? null : next
    setGrid(next)
    // Les sections posées sur un temps suivent la grille.
    if (current !== null && next !== null) {
      const followed = followGrid(sectionsRef.current, current.beats, next.beats)
      if (followed !== sectionsRef.current) {
        setSections(followed)
        sectionsFollowed.current = true
      }
    }
    pendingGrid.current = saved
    window.clearTimeout(saveGridTimer.current)
    saveGridTimer.current = window.setTimeout(() => {
      saveGridTimer.current = undefined
      saveSong({ grid: saved, ...followedSections() })
    }, GRID_SAVE_DELAY_MS)
  }

  /**
   * Change la signature. Le serveur regroupe les temps en mesures (d'après les temps forts
   * détectés, ou les débuts de section d'une grille réglée à la main) : la grille revient avec
   * sa réponse. Un réglage de grille en attente part avec, pour être regroupé lui aussi.
   */
  const changeBeatsPerBar = (beatsPerBar: number) => {
    const pending = saveGridTimer.current !== undefined
    window.clearTimeout(saveGridTimer.current)
    saveGridTimer.current = undefined
    saveSong(pending ? { grid: pendingGrid.current, beatsPerBar, ...followedSections() } : { beatsPerBar })
  }

  const setFixedTempo = (bpm: number) => {
    const duration = engineRef.current?.duration ?? song.duration_s ?? gridRef.current?.beats.at(-1) ?? 0
    if (duration > 0) changeGrid((current) => fixedGrid(current, bpm, duration, current.beatsPerBar))
  }
  const tap = useTapTempo(setFixedTempo)

  const nudgeGrid = (seconds: number) => changeGrid((current) => shiftGrid(current, seconds))

  const downbeatHere = () => changeGrid((current) => downbeatAt(current, currentTime))

  const changeZoom = (level: number) => {
    setZoom(Math.min(ZOOM_LEVELS.length - 1, Math.max(0, level)))
  }

  const analyze = useCallback(() => {
    api.analyzeSong(song.id).then(onSongUpdate, () => {})
  }, [song.id, onSongUpdate])

  // Décalage des paroles : réglé localement tout de suite, enregistré à la fin des réglages.
  const [lyricsOffset, setLyricsOffset] = useState(song.lyrics_offset)
  const saveOffsetTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (saveOffsetTimer.current === undefined) setLyricsOffset(song.lyrics_offset)
  }, [song.id, song.lyrics_offset])
  const changeLyricsOffset = (offset: number) => {
    const rounded = Math.round(offset * 1000) / 1000
    setLyricsOffset(rounded)
    window.clearTimeout(saveOffsetTimer.current)
    saveOffsetTimer.current = window.setTimeout(() => {
      saveOffsetTimer.current = undefined
      saveSong({ lyricsOffset: rounded })
    }, GRID_SAVE_DELAY_MS)
  }

  const fetchLyrics = useCallback(() => {
    api.fetchLyrics(song.id).then(onSongUpdate, () => {})
  }, [song.id, onSongUpdate])

  // Paroles jamais cherchées (morceau importé avant la recherche automatique) : on la lance.
  const lyricsNeverFetched = song.lyrics_status === 'none'
  useEffect(() => {
    if (lyricsNeverFetched) fetchLyrics()
  }, [lyricsNeverFetched, fetchLyrics])

  const detectSections = useCallback(() => {
    api.detectSections(song.id).then(onSongUpdate, () => {})
  }, [song.id, onSongUpdate])

  // Morceau sans sections, dont les sections n'ont jamais été détectées (importé avant la
  // détection automatique) : on la lance toute seule, dès qu'il y a une grille.
  const sectionsNeverDetected =
    song.sections_status === 'none' && song.tempo_status === 'done' && song.sections.length === 0
  useEffect(() => {
    if (sectionsNeverDetected) detectSections()
  }, [sectionsNeverDetected, detectSections])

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
    ws.on('decode', (duration) => setWaveDuration(duration))
    // Échelle réelle de l'affichage (zoom, largeur de la fenêtre) : sert à alléger la grille.
    ws.on('redrawcomplete', () => {
      const duration = ws.getDuration()
      if (duration > 0) setPxPerSec(ws.getWrapper().clientWidth / duration)
    })

    wavesurferRef.current = ws
    setWaveWrapper(ws.getWrapper())
    setWaveDuration(0)
    return () => {
      wavesurferRef.current = null
      setWaveWrapper(null)
      ws.destroy()
    }
  }, [song.id])

  // Zoom, appliqué une fois l'audio décodé (wavesurfer le refuse avant).
  useEffect(() => {
    if (waveDuration > 0) wavesurferRef.current?.zoom(ZOOM_LEVELS[zoom])
  }, [zoom, waveDuration])

  // Moteur audio : rechargé quand le morceau change ou quand les pistes deviennent disponibles.
  useEffect(() => {
    const sources: StemSource[] = stemNames.map((name) => ({
      name,
      url: name === ORIGINAL_STEM ? api.audioUrl(song.id) : api.stemUrl(song.id, name),
    }))
    const abort = new AbortController()
    let loaded: MixerEngine | null = null

    setLoad({ kind: 'loading', loaded: 0, total: sources.length })
    setStems(initialStems(stemNames, songMix.current))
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
        created.onEnded(() => {
          setPlaying(false)
          onEndedRef.current?.()
        })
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

  useEffect(() => {
    engine?.setMetronome(metronome.enabled ? grid : null, metronome.withDrums)
  }, [engine, metronome.enabled, metronome.withDrums, grid])
  useEffect(() => engine?.setMetronomeVolume(metronome.volume), [engine, metronome.volume])

  /** Décompte avant la lecture, si la case est cochée et qu'il y a une grille. */
  const countInSettings = (): CountIn | undefined =>
    countIn.enabled && grid !== null ? { beats: countIn.bars * grid.beatsPerBar, grid } : undefined

  // Lecture automatique (setlist) : depuis le début, avec le décompte réglé, même s'il est
  // désactivé pour la lecture normale. engineRef écarte le moteur du morceau précédent, déjà
  // libéré mais encore dans l'état pendant ce rendu.
  const autoPlayed = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (autoPlay === undefined || autoPlayed.current === autoPlay) return
    if (!engine || engineRef.current !== engine) return
    autoPlayed.current = autoPlay
    engine.pause()
    engine.seek(0)
    const withCountIn = grid !== null ? { beats: countIn.bars * grid.beatsPerBar, grid } : undefined
    void engine.play(withCountIn).then(() => setPlaying(engine.isPlaying))
  }, [autoPlay, engine, grid, countIn.bars])

  const togglePlay = async () => {
    const current = engineRef.current
    if (!current) return
    await current.toggle(countInSettings())
    setPlaying(current.isPlaying)
  }

  const goToStart = () => engineRef.current?.seek(0)

  const saveSections = (next: Section[]) => {
    setSections(next)
    sectionsFollowed.current = false
    saveSong({ sections: next })
  }

  /** Début de section : le temps fort le plus proche de la position de lecture. */
  const sectionStartHere = () => {
    const snapped = grid === null ? null : nearestDownbeatTime(grid, currentTime)
    return Math.round(Math.max(0, snapped ?? currentTime) * 1000) / 1000
  }

  const addSection = () => {
    const start = sectionStartHere()
    const existing = sectionStartingAt(sections, start)
    if (existing >= 0) return { index: existing, name: sections[existing].name }
    const name = nextSectionName(sections)
    const next = sortSections([...sections, { name, start }])
    saveSections(next)
    return { index: sectionStartingAt(next, start), name }
  }

  const renameSection = (index: number, name: string) =>
    saveSections(sections.map((s, i) => (i === index ? { ...s, name } : s)))

  const moveSectionHere = (index: number, name: string) => {
    const start = sectionStartHere()
    const existing = sectionStartingAt(sections, start)
    if (existing >= 0 && existing !== index) return
    saveSections(sortSections(sections.map((s, i) => (i === index ? { name, start } : s))))
  }

  const deleteSection = (index: number) => saveSections(sections.filter((_, i) => i !== index))

  /** Lecture à partir du début de la section, après le décompte s'il est activé. */
  const playSection = async (index: number) => {
    const current = engineRef.current
    const section = sections[index]
    if (!current || !section) return
    current.pause()
    current.seek(section.start)
    await current.play(countInSettings())
    setPlaying(current.isPlaying)
  }

  const changeRate = (delta: number) => {
    setRate((r) => Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, r + delta)) * 100) / 100)
  }

  const changeSemitones = (delta: number) => {
    setSemitones((s) => Math.min(MAX_SEMITONES, Math.max(-MAX_SEMITONES, s + delta)))
  }

  const changeStem = (name: string, change: Partial<StemsState[string]>) => {
    const next = { ...stemsRef.current, [name]: { ...stemsRef.current[name], ...change } }
    setStems(next)
    window.clearTimeout(saveMixTimer.current)
    saveMixTimer.current = window.setTimeout(() => {
      saveMixTimer.current = undefined
      saveSong({ mix: next })
    }, GRID_SAVE_DELAY_MS)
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
        case 'Home':
          event.preventDefault()
          goToStart()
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
        case 'm':
        case 'M':
          if (grid !== null) setMetronome((m) => ({ ...m, enabled: !m.enabled }))
          break
        case 'ArrowLeft':
        case 'ArrowRight':
          event.preventDefault()
          nudgeGrid((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? FINE_NUDGE_S : NUDGE_S))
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
        {waveWrapper && grid !== null && (
          <BeatGridOverlay wrapper={waveWrapper} duration={waveDuration} grid={grid} pxPerSec={pxPerSec} />
        )}
        {waveWrapper && <SectionMarkers wrapper={waveWrapper} duration={waveDuration} sections={sections} />}
        <Sections
          sections={sections}
          currentTime={currentTime}
          onAdd={addSection}
          onRename={renameSection}
          onMoveHere={moveSectionHere}
          onDelete={deleteSection}
          onPlay={(index) => void playSection(index)}
          status={song.sections_status}
          canDetect={grid !== null}
          onDetect={() => {
            const manual = sections.length > 0
            if (manual && !window.confirm(`Remplacer les ${sections.length} sections par celles détectées ?`)) return
            detectSections()
          }}
          disabled={!(load.kind === 'ready' && engine !== null)}
        />
        <Mixer
          names={stemNames}
          stems={stems}
          onChange={changeStem}
          metronome={metronome}
          metronomeAvailable={grid !== null}
          onMetronomeChange={(change) => setMetronome((m) => ({ ...m, ...change }))}
          drumsStart={engine?.drumsStart ?? null}
        >
          {separation}
        </Mixer>
        <Lyrics
          lyrics={song.lyrics}
          status={song.lyrics_status}
          offset={lyricsOffset}
          currentTime={currentTime}
          onSeek={(time) => engineRef.current?.seek(time)}
          onOffset={changeLyricsOffset}
          onFetch={fetchLyrics}
        />
        {grid !== null && (
          <BeatGridControls
            grid={grid}
            modified={detectedGrid !== null && !sameGrid(grid, detectedGrid)}
            zoom={zoom}
            onZoom={changeZoom}
            onNudge={nudgeGrid}
            onDownbeatHere={downbeatHere}
            onReset={() => changeGrid(null)}
          />
        )}

        {load.kind === 'loading' && (
          <p className="muted">
            Chargement des pistes… {load.loaded}/{load.total}
          </p>
        )}
        {load.kind === 'error' && <p className="error">{load.message}</p>}

        <div className="controls">
          <button onClick={goToStart} disabled={!ready} aria-label="Revenir au début" title="Revenir au début (Début)">
            ⏮
          </button>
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
            grid={grid}
            status={song.tempo_status}
            rate={rate}
            onFixedTempo={setFixedTempo}
            onHalve={() => changeGrid(halveGrid)}
            onDouble={() => changeGrid(doubleGrid)}
            onAnalyze={analyze}
            onTap={tap}
            beatsPerBar={song.beats_per_bar}
            onBeatsPerBar={changeBeatsPerBar}
          />

          <span className="count-in">
            <label className="checkbox" title={grid === null ? 'Il faut un tempo' : undefined}>
              <input
                type="checkbox"
                checked={countIn.enabled}
                disabled={grid === null}
                onChange={(e) => setCountIn((c) => ({ ...c, enabled: e.target.checked }))}
              />
              Décompte
            </label>
            <select
              value={countIn.bars}
              disabled={grid === null || !countIn.enabled}
              onChange={(e) => setCountIn((c) => ({ ...c, bars: Number(e.target.value) }))}
              aria-label="Durée du décompte"
            >
              {COUNT_IN_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n} mesure{n > 1 ? 's' : ''} ({n * song.beats_per_bar} temps)
                </option>
              ))}
            </select>
          </span>
        </div>

        <p className="shortcuts muted">
          Raccourcis : <kbd>Espace</kbd> lecture/pause · <kbd>Début</kbd> revenir au début ·{' '}
          <kbd>+</kbd> <kbd>-</kbd> vitesse ·{' '}
          <kbd>1</kbd>…<kbd>{stemNames.length}</kbd> activer/couper une piste · <kbd>T</kbd> tap
          tempo · <kbd>C</kbd> décompte on/off · <kbd>M</kbd> métronome on/off · <kbd>←</kbd>{' '}
          <kbd>→</kbd> décaler la grille (<kbd>Maj</kbd> : réglage fin)
        </p>
      </section>
    </>
  )
}
