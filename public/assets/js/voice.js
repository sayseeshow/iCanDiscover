import { apiPostForm, apiPostJson, apiPostTts } from './api.js';

export class VoiceController {
  constructor(mode = 'false', deps = {}) {
    this.mode = mode; // 'false' | 'standard' | 'live'
    this.liveWs = null;
    this.inactivityTimer = null;

    this.deps = {
      fetchTts: deps.fetchTts || apiPostTts,
      createAudio: deps.createAudio || ((url) => new Audio(url)),
      createObjectUrl: deps.createObjectUrl || ((blob) => URL.createObjectURL(blob)),
      revokeObjectUrl: deps.revokeObjectUrl || ((url) => URL.revokeObjectURL(url)),
      getSpeechSynthesis: deps.getSpeechSynthesis || (() => (
        typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
      )),
      createUtterance: deps.createUtterance || ((text) => (
        typeof SpeechSynthesisUtterance !== 'undefined' ? new SpeechSynthesisUtterance(text) : null
      )),
    };

    this.playbackState = 'idle'; // 'idle' | 'loading' | 'playing' | 'paused'
    this.playbackSeq = 0;
    this.ttsAbort = null;
    this.currentAudio = null;
    this.currentAudioUrl = null;
    this.currentUtterance = null;
    this.activeBackend = null; // 'audio' | 'speech' | null
    this.stateListeners = new Set();
  }

  isEnabled() {
    return this.mode === 'standard' || this.mode === 'live';
  }

  getPlaybackState() {
    return this.playbackState;
  }

  onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  setPlaybackState(nextState) {
    if (this.playbackState === nextState) return;
    this.playbackState = nextState;
    for (const listener of this.stateListeners) {
      try {
        listener(nextState);
      } catch {
        // Ignore listener errors so playback control never breaks
      }
    }
  }

  cleanupAudioHandle() {
    if (this.currentAudio) {
      this.currentAudio.onended = null;
      this.currentAudio.onerror = null;
      this.currentAudio.onpause = null;
      this.currentAudio.onplay = null;
      try {
        this.currentAudio.pause();
      } catch {
        // Ignore pause errors on disposed Audio elements
      }
      this.currentAudio = null;
    }
    if (this.currentAudioUrl) {
      try {
        this.deps.revokeObjectUrl(this.currentAudioUrl);
      } catch {
        // Ignore revoke errors
      }
      this.currentAudioUrl = null;
    }
  }

  async dictateOnce(language, onTranscript) {
    if (!this.isEnabled()) return;

    // Prefer native Web Speech API (0 tokens) when supported
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (this.mode === 'standard' && SpeechRec) {
      return new Promise((resolve) => {
        const rec = new SpeechRec();
        rec.lang = language === 'fr' ? 'fr-FR' : 'en-US';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (evt) => {
          const text = evt.results?.[0]?.[0]?.transcript || '';
          if (text) onTranscript(text);
          resolve(text);
        };
        rec.onerror = () => resolve('');
        rec.onend = () => resolve('');
        rec.start();
      });
    }

    // Fallback: record short audio snippet and send to /api/voice/transcribe
    if (this.mode === 'standard' && navigator.mediaDevices?.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.start();
      await new Promise((r) => setTimeout(r, 4000));
      recorder.stop();
      await new Promise((r) => {
        recorder.onstop = r;
      });
      stream.getTracks().forEach((tr) => tr.stop());
      const blob = new Blob(chunks, { type: 'audio/webm' });
      if (blob.size > 2 * 1024 * 1024) return '';
      const fd = new FormData();
      fd.append('audio', blob, 'speech.webm');
      fd.append('language', language);
      const res = await apiPostForm('/api/voice/transcribe', fd);
      if (res.text) onTranscript(res.text);
      return res.text || '';
    }

    // Live Push-to-Talk via server-issued ephemeral token (60s auto-cutoff)
    if (this.mode === 'live') {
      const tokenData = await apiPostJson('/api/voice/token', { language });
      if (!tokenData.ephemeralToken) return '';
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = setTimeout(() => {
        this.closeLive();
      }, 60000);
    }
    return '';
  }

  async speak(text, language) {
    this.stop();
    const clipped = String(text || '').trim().slice(0, 1500);
    if (!clipped || !this.isEnabled()) return;

    const seq = this.playbackSeq;

    if (this.mode === 'standard') {
      this.setPlaybackState('loading');
      const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      this.ttsAbort = abortCtrl;
      try {
        const res = await this.deps.fetchTts(
          { text: clipped, language },
          abortCtrl ? { signal: abortCtrl.signal } : {}
        );
        if (seq !== this.playbackSeq) return;
        this.ttsAbort = null;

        if (res?.audioBlob) {
          const url = this.deps.createObjectUrl(res.audioBlob);
          const audio = this.deps.createAudio(url);
          this.currentAudio = audio;
          this.currentAudioUrl = url;
          this.activeBackend = 'audio';

          audio.onplay = () => {
            if (seq === this.playbackSeq) {
              this.setPlaybackState('playing');
            }
          };
          audio.onpause = () => {
            if (seq === this.playbackSeq && !audio.ended && this.playbackState === 'playing') {
              this.setPlaybackState('paused');
            }
          };
          audio.onended = () => {
            if (seq === this.playbackSeq) {
              this.stop();
            }
          };
          audio.onerror = () => {
            if (seq === this.playbackSeq) {
              this.stop();
            }
          };

          await audio.play();
          if (seq !== this.playbackSeq) {
            this.cleanupAudioHandle();
            return;
          }
          this.setPlaybackState('playing');
          return;
        }
      } catch (err) {
        this.ttsAbort = null;
        this.cleanupAudioHandle();
        this.activeBackend = null;
        if (err?.name === 'AbortError' || seq !== this.playbackSeq) {
          return;
        }
        // Fallback to Web Speech Synthesis below
      }
    }

    if (seq !== this.playbackSeq) return;

    const synth = this.deps.getSpeechSynthesis();
    if (!synth) {
      this.setPlaybackState('idle');
      return;
    }

    synth.cancel();
    const utter = this.deps.createUtterance(clipped);
    if (!utter) {
      this.setPlaybackState('idle');
      return;
    }
    utter.lang = language === 'fr' ? 'fr-FR' : 'en-US';
    this.currentUtterance = utter;
    this.activeBackend = 'speech';

    utter.onstart = () => {
      if (seq === this.playbackSeq) {
        this.setPlaybackState('playing');
      }
    };
    utter.onpause = () => {
      if (seq === this.playbackSeq) {
        this.setPlaybackState('paused');
      }
    };
    utter.onresume = () => {
      if (seq === this.playbackSeq) {
        this.setPlaybackState('playing');
      }
    };
    utter.onend = () => {
      if (seq === this.playbackSeq) {
        this.stop();
      }
    };
    utter.onerror = () => {
      if (seq === this.playbackSeq) {
        this.stop();
      }
    };

    this.setPlaybackState('playing');
    synth.speak(utter);
  }

  async pause() {
    if (this.playbackState !== 'playing') return;
    if (this.activeBackend === 'audio' && this.currentAudio) {
      this.currentAudio.pause();
      this.setPlaybackState('paused');
      return;
    }
    if (this.activeBackend === 'speech') {
      const synth = this.deps.getSpeechSynthesis();
      if (synth && typeof synth.pause === 'function') {
        synth.pause();
      }
      this.setPlaybackState('paused');
    }
  }

  async resume() {
    if (this.playbackState !== 'paused') return;
    if (this.activeBackend === 'audio' && this.currentAudio) {
      try {
        await this.currentAudio.play();
        this.setPlaybackState('playing');
      } catch {
        this.stop();
      }
      return;
    }
    if (this.activeBackend === 'speech') {
      const synth = this.deps.getSpeechSynthesis();
      if (synth && typeof synth.resume === 'function') {
        synth.resume();
      }
      this.setPlaybackState('playing');
    }
  }

  async togglePlayPause(text, language) {
    if (this.playbackState === 'playing') {
      await this.pause();
      return;
    }
    if (this.playbackState === 'paused') {
      await this.resume();
      return;
    }
    if (this.playbackState === 'loading') {
      this.stop();
      return;
    }
    await this.speak(text, language);
  }

  stop() {
    this.playbackSeq += 1;
    if (this.ttsAbort) {
      try {
        this.ttsAbort.abort();
      } catch {
        // Ignore abort errors
      }
      this.ttsAbort = null;
    }
    this.cleanupAudioHandle();
    if (this.activeBackend === 'speech' || this.currentUtterance) {
      const synth = this.deps.getSpeechSynthesis();
      if (synth && typeof synth.cancel === 'function') {
        try {
          synth.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
    }
    this.currentUtterance = null;
    this.activeBackend = null;
    this.setPlaybackState('idle');
  }

  closeLive() {
    clearTimeout(this.inactivityTimer);
    if (this.liveWs) {
      this.liveWs.close();
      this.liveWs = null;
    }
  }
}
