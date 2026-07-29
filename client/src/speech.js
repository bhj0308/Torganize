import { useCallback, useEffect, useRef, useState } from 'react'
import { SpeechRecognition as NativeSpeech } from '@capgo/capacitor-speech-recognition'
import { isNative } from './native.js'

const WebSpeech =
  typeof window !== 'undefined' &&
  (window.SpeechRecognition || window.webkitSpeechRecognition)

/**
 * Unified speech-to-text.
 * Native (iOS/Android): @capgo/capacitor-speech-recognition
 * Web: Web Speech API (requires a secure origin — https or localhost)
 *
 * Exposes `error` so permission/availability failures are visible to the user
 * instead of the mic silently switching itself off.
 */
export function useSpeech({ onFinal }) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const [supported, setSupported] = useState(isNative ? true : Boolean(WebSpeech))
  const webRecRef = useRef(null)
  const startingRef = useRef(false)
  const onFinalRef = useRef(onFinal)
  onFinalRef.current = onFinal

  // --- native availability ---
  useEffect(() => {
    if (!isNative) return
    NativeSpeech.available()
      .then(({ available }) => setSupported(available))
      .catch(() => setSupported(false))
  }, [])

  // --- web recognizer ---
  useEffect(() => {
    if (isNative || !WebSpeech) return
    const rec = new WebSpeech()
    rec.continuous = false
    rec.interimResults = true
    rec.lang = navigator.language || 'en-US'
    rec.onresult = (e) => {
      let finalText = ''
      let interimText = ''
      for (const result of e.results) {
        if (result.isFinal) finalText += result[0].transcript
        else interimText += result[0].transcript
      }
      setInterim(interimText)
      if (finalText.trim()) onFinalRef.current(finalText.trim())
    }
    rec.onend = () => { setListening(false); setInterim('') }
    rec.onerror = (e) => {
      setListening(false)
      setInterim('')
      setError(
        e.error === 'not-allowed'
          ? 'Microphone permission denied'
          : e.error === 'no-speech'
            ? "Didn't catch that"
            : 'Voice input failed'
      )
    }
    webRecRef.current = rec
    return () => rec.abort()
  }, [])

  // --- native listeners ---
  useEffect(() => {
    if (!isNative) return
    const subs = []
    NativeSpeech.addListener('partialResults', ({ matches }) => {
      if (matches?.[0]) setInterim(matches[0])
    }).then((s) => subs.push(s))
    NativeSpeech.addListener('listeningState', ({ status }) => {
      if (status === 'stopped') setListening(false)
    }).then((s) => subs.push(s))
    // Without this a native error leaves the UI stuck on "Listening…"
    NativeSpeech.addListener('error', (e) => {
      setListening(false)
      setInterim('')
      setError(e?.message || 'Voice input failed')
    }).then((s) => subs.push(s))
    return () => subs.forEach((s) => s?.remove())
  }, [])

  const start = useCallback(async () => {
    if (listening || startingRef.current) return
    startingRef.current = true
    setError('')

    if (isNative) {
      try {
        // Android and iOS both require an explicit runtime grant. Ask every
        // time we're not already granted — a denied prompt is the most common
        // reason recording appears to "do nothing".
        let perm = await NativeSpeech.checkPermissions()
        if (perm.speechRecognition !== 'granted') {
          perm = await NativeSpeech.requestPermissions()
        }
        if (perm.speechRecognition !== 'granted') {
          setError('Microphone access denied — enable it in Settings')
          return
        }

        setListening(true)
        const { matches } = await NativeSpeech.start({
          language: navigator.language || 'en-US',
          partialResults: true,
          popup: false,
          maxResults: 1,
        })
        setListening(false)
        setInterim('')
        if (matches?.[0]?.trim()) onFinalRef.current(matches[0].trim())
        else setError("Didn't catch that")
      } catch (e) {
        setListening(false)
        setInterim('')
        setError(e?.message || 'Voice input failed')
      } finally {
        startingRef.current = false
      }
      return
    }

    // web
    try {
      setListening(true)
      webRecRef.current?.start()
    } catch {
      setListening(false)
      setError('Voice input unavailable')
    } finally {
      startingRef.current = false
    }
  }, [listening])

  const stop = useCallback(() => {
    if (isNative) {
      NativeSpeech.stop().catch(() => {})
      setListening(false)
    } else {
      webRecRef.current?.stop()
    }
  }, [])

  return {
    supported,
    listening,
    interim,
    error,
    clearError: () => setError(''),
    start,
    stop,
  }
}
