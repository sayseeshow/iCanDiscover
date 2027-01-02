import { apiPostForm, apiPostJson, apiPostTts } from './api.js';

function cleanSpeechFragment(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensureSentencePunctuation(raw) {
  const s = cleanSpeechFragment(raw);
  if (!s) return '';
  return /[.!?:;…]$/.test(s) ? s : `${s}.`;
}

/**
 * Splits text or blocks into speech-friendly chunks <= maxChars,
 * preferring paragraph then sentence then word boundaries.
 * @param {string|string[]} input
 * @param {number} maxChars
 * @returns {string[]}
 */
export function splitSpeechChunks(input, maxChars = 1800) {
  const blocks = (Array.isArray(input) ? input : [input])
    .map((part) => cleanSpeechFragment(part))
    .filter(Boolean);

  if (blocks.length === 0) return [];

  const atomicPieces = [];
  for (const block of blocks) {
    if (block.length <= maxChars) {
      atomicPieces.push(block);
      continue;
    }
    const sentences = block.split(/(?<=[.!?…])\s+/);
    for (const sentence of sentences) {
      const s = sentence.trim();
      if (!s) continue;
      if (s.length <= maxChars) {
        atomicPieces.push(s);
        continue;
      }
      const words = s.split(/\s+/);
      let line = '';
      for (const word of words) {
        if (!line) {
          line = word.slice(0, maxChars);
        } else if (line.length + 1 + word.length <= maxChars) {
          line += ` ${word}`;
        } else {
          atomicPieces.push(line);
          line = word.slice(0, maxChars);
        }
      }
      if (line) atomicPieces.push(line);
    }
  }

  const chunks = [];
  let current = '';
  for (const piece of atomicPieces) {
    if (!current) {
      current = piece;
    } else if (current.length + 1 + piece.length <= maxChars) {
      current += ` ${piece}`;
    } else {
      chunks.push(current);
      current = piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function buildDiagramSpeechText(diagram, isFr) {
  if (!diagram || typeof diagram !== 'object') return '';
  const parts = [];
  const title = cleanSpeechFragment(diagram.title);
  const label = isFr ? 'Schéma récapitulatif' : 'Diagram summary';
  if (title) {
    parts.push(ensureSentencePunctuation(`${label} : ${title}`).replace(' : .', '.'));
  } else {
    parts.push(ensureSentencePunctuation(label));
  }

  const caption = ensureSentencePunctuation(diagram.caption);
  if (caption) parts.push(caption);

  if (diagram.type === 'timeline' && Array.isArray(diagram.steps) && diagram.steps.length > 0) {
    for (const step of diagram.steps) {
      const head = [cleanSpeechFragment(step.timeLabel), cleanSpeechFragment(step.label)].filter(Boolean).join(', ');
      const desc = cleanSpeechFragment(step.description);
      const line = [head, desc].filter(Boolean).join(' : ');
      if (line) parts.push(ensureSentencePunctuation(line));
    }
    return parts.join(' ');
  }

  if (diagram.type === 'comparison' && Array.isArray(diagram.columns) && diagram.columns.length > 0) {
    for (const col of diagram.columns) {
      const head = cleanSpeechFragment(col.title);
      const sum = cleanSpeechFragment(col.summary);
      const pts = Array.isArray(col.points)
        ? col.points.map((p) => ensureSentencePunctuation(p)).filter(Boolean).join(' ')
        : '';
      const line = [head, sum, pts].filter(Boolean).join('. ');
      if (line) parts.push(ensureSentencePunctuation(line));
    }
    return parts.join(' ');
  }

  if ((diagram.type === 'concept_map' || diagram.type === 'flowchart') && Array.isArray(diagram.nodes) && diagram.nodes.length > 0) {
    const nodeLabelById = new Map();
    for (const node of diagram.nodes) {
      const nLabel = cleanSpeechFragment(node.label);
      if (node.id && nLabel) nodeLabelById.set(node.id, nLabel);
      const desc = cleanSpeechFragment(node.description);
      const line = [nLabel, desc].filter(Boolean).join(' : ');
      if (line) parts.push(ensureSentencePunctuation(line));
    }
    if (Array.isArray(diagram.edges) && diagram.edges.length > 0) {
      const transitions = [];
      for (const edge of diagram.edges.slice(0, 8)) {
        const from = nodeLabelById.get(edge.from);
        const to = nodeLabelById.get(edge.to);
        const eLabel = cleanSpeechFragment(edge.label || edge.condition);
        if (from && to) {
          transitions.push(eLabel ? `${from} (${eLabel}) vers ${to}` : `${from} vers ${to}`);
        }
      }
      if (transitions.length > 0 && !isFr) {
        parts.push(ensureSentencePunctuation(
          `Connections: ${transitions.map((tr) => tr.replace(' vers ', ' to ')).join('; ')}`
        ));
      } else if (transitions.length > 0) {
        parts.push(ensureSentencePunctuation(`Relations : ${transitions.join(' ; ')}`));
      }
    }
    return parts.join(' ');
  }

  if (diagram.type === 'code_walkthrough' && Array.isArray(diagram.codeLines) && diagram.codeLines.length > 0) {
    const annotations = [];
    for (const line of diagram.codeLines) {
      const ann = cleanSpeechFragment(line.annotation);
      if (ann) annotations.push(ensureSentencePunctuation(ann));
    }
    if (annotations.length > 0) {
      parts.push(...annotations);
      return parts.join(' ');
    }
  }

  if (Array.isArray(diagram.fallbackNodes) && diagram.fallbackNodes.length > 0) {
    for (const fn of diagram.fallbackNodes) {
      const line = [cleanSpeechFragment(fn.label), cleanSpeechFragment(fn.summary)].filter(Boolean).join(' : ');
      if (line) parts.push(ensureSentencePunctuation(line));
    }
  }

  return parts.join(' ');
}

/**
 * Builds the complete spoken lesson chunks for a module so listening can
 * fully substitute for reading the page and prepare for the diagnostic quiz.
 * @param {object} mod
 * @param {object} data
 * @param {string} language
 * @param {number} maxChunkChars
 * @returns {string[]}
 */
export function buildModuleSpeechSegments(mod, data, language = 'en', maxChunkChars = 1800) {
  if (!mod || !data) return [];
  const isFr = String(language || '').toLowerCase().startsWith('fr');
  const blocks = [];

  const title = ensureSentencePunctuation(mod.title);
  const objective = cleanSpeechFragment(mod.objective);
  const intro = [title];
  if (objective && objective.toLowerCase() !== cleanSpeechFragment(mod.title).toLowerCase()) {
    intro.push(ensureSentencePunctuation(objective));
  }
  if (data.summary) {
    intro.push(ensureSentencePunctuation(isFr ? "L'essentiel" : 'The essentials'));
    intro.push(ensureSentencePunctuation(data.summary));
  }
  const introText = intro.filter(Boolean).join(' ');
  if (introText) blocks.push(introText);

  const steps = Array.isArray(data.explanationSteps) ? data.explanationSteps : [];
  if (steps.length > 0) {
    blocks.push(ensureSentencePunctuation(isFr ? 'Explication détaillée par étapes' : 'Detailed step-by-step explanation'));
    steps.forEach((step, idx) => {
      const stepPrefix = isFr ? `Étape ${idx + 1}` : `Step ${idx + 1}`;
      const stTitle = cleanSpeechFragment(step.title);
      const stBody = ensureSentencePunctuation(step.body);
      const header = stTitle ? ensureSentencePunctuation(`${stepPrefix} : ${stTitle}`) : ensureSentencePunctuation(stepPrefix);
      const stepBlock = [header, stBody].filter(Boolean).join(' ');
      if (stepBlock) blocks.push(stepBlock);
    });
  }

  if (data.analogy) {
    const anaHead = ensureSentencePunctuation(isFr ? 'Analogie du quotidien' : 'Everyday analogy');
    blocks.push(`${anaHead} ${ensureSentencePunctuation(data.analogy)}`);
  }

  const diagramText = buildDiagramSpeechText(data.diagram, isFr);
  if (diagramText) {
    blocks.push(diagramText);
  }

  const takeaways = Array.isArray(data.keyTakeaways) ? data.keyTakeaways : [];
  if (takeaways.length > 0) {
    const takeHead = ensureSentencePunctuation(isFr ? 'Points clés à retenir' : 'Key takeaways');
    const takeItems = takeaways.map((tk) => ensureSentencePunctuation(tk)).filter(Boolean);
    if (takeItems.length > 0) {
      blocks.push(`${takeHead} ${takeItems.join(' ')}`);
    }
  }

  return splitSpeechChunks(blocks, maxChunkChars);
}

/**
 * Builds spoken chunks for a targeted remediation micro-module.
 * @param {object} remMod
 * @param {object} rem
 * @param {string} language
 * @param {number} maxChunkChars
 * @returns {string[]}
 */
export function buildRemediationSpeechSegments(remMod, rem, language = 'en', maxChunkChars = 1800) {
  if (!rem) return [];
  const isFr = String(language || '').toLowerCase().startsWith('fr');
  const blocks = [];
  const title = ensureSentencePunctuation(rem.title || remMod?.title);
  if (title) blocks.push(title);
  if (rem.explanation) blocks.push(ensureSentencePunctuation(rem.explanation));
  if (rem.newAnalogy) {
    const anaHead = ensureSentencePunctuation(isFr ? 'Nouvelle analogie' : 'New analogy');
    blocks.push(`${anaHead} ${ensureSentencePunctuation(rem.newAnalogy)}`);
  }
  const diagText = buildDiagramSpeechText(rem.simplifiedDiagram, isFr);
  if (diagText) blocks.push(diagText);
  return splitSpeechChunks(blocks, maxChunkChars);
}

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
    this.prefetchAbort = null;
    this.prefetchedSegments = new Map();
    this.currentAudio = null;
    this.currentAudioUrl = null;
    this.currentAudioDone = null;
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
    if (this.currentAudioDone) {
      const done = this.currentAudioDone;
      this.currentAudioDone = null;
      done('aborted');
    }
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

  prefetchSegment(segments, index, language, seq) {
    if (index >= segments.length || this.prefetchedSegments.has(index) || seq !== this.playbackSeq) {
      return;
    }
    const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.prefetchAbort = abortCtrl;
    const promise = this.deps.fetchTts(
      { text: segments[index], language },
      abortCtrl ? { signal: abortCtrl.signal } : {}
    ).catch((err) => ({ error: err }));
    this.prefetchedSegments.set(index, promise);
  }

  async playAudioSegments(segments, startIndex, language, seq) {
    for (let idx = startIndex; idx < segments.length; idx++) {
      if (seq !== this.playbackSeq) return;

      let res;
      if (this.prefetchedSegments.has(idx)) {
        res = await this.prefetchedSegments.get(idx);
        this.prefetchedSegments.delete(idx);
        if (res && res.error) {
          if (res.error?.name === 'AbortError' || seq !== this.playbackSeq) return;
          throw res.error;
        }
      } else {
        this.setPlaybackState('loading');
        const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        this.ttsAbort = abortCtrl;
        res = await this.deps.fetchTts(
          { text: segments[idx], language },
          abortCtrl ? { signal: abortCtrl.signal } : {}
        );
        this.ttsAbort = null;
      }

      if (seq !== this.playbackSeq) return;

      if (!res?.audioBlob) {
        this.playSpeechSegments(segments.slice(idx), language, seq);
        return;
      }

      const url = this.deps.createObjectUrl(res.audioBlob);
      const audio = this.deps.createAudio(url);
      this.currentAudio = audio;
      this.currentAudioUrl = url;
      this.activeBackend = 'audio';

      const completed = await new Promise((resolve, reject) => {
        this.currentAudioDone = resolve;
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
          this.currentAudioDone = null;
          resolve('ended');
        };
        audio.onerror = () => {
          this.currentAudioDone = null;
          reject(new Error('Audio element playback failed'));
        };

        Promise.resolve(audio.play())
          .then(() => {
            if (seq !== this.playbackSeq) {
              this.currentAudioDone = null;
              resolve('aborted');
              return;
            }
            this.setPlaybackState('playing');
            if (idx + 1 < segments.length) {
              this.prefetchSegment(segments, idx + 1, language, seq);
            }
          })
          .catch((playErr) => {
            this.currentAudioDone = null;
            reject(playErr);
          });
      });

      this.cleanupAudioHandle();
      if (completed !== 'ended' || seq !== this.playbackSeq) {
        return;
      }
    }

    if (seq === this.playbackSeq) {
      this.stop();
    }
  }

  playSpeechSegments(segments, language, seq) {
    if (seq !== this.playbackSeq) return;
    const synth = this.deps.getSpeechSynthesis();
    if (!synth) {
      this.setPlaybackState('idle');
      return;
    }

    const utterancesText = splitSpeechChunks(segments, 280);
    if (utterancesText.length === 0) {
      this.setPlaybackState('idle');
      return;
    }

    synth.cancel();
    this.activeBackend = 'speech';
    let idx = 0;

    const speakNext = () => {
      if (seq !== this.playbackSeq || idx >= utterancesText.length) {
        if (seq === this.playbackSeq) {
          this.stop();
        }
        return;
      }
      const utter = this.deps.createUtterance(utterancesText[idx]);
      if (!utter) {
        this.stop();
        return;
      }
      utter.lang = language === 'fr' ? 'fr-FR' : 'en-US';
      this.currentUtterance = utter;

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
        if (seq !== this.playbackSeq) return;
        idx += 1;
        speakNext();
      };
      utter.onerror = () => {
        if (seq === this.playbackSeq) {
          this.stop();
        }
      };

      this.setPlaybackState('playing');
      synth.speak(utter);
    };

    speakNext();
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

  async speak(textOrSegments, language) {
    this.stop();
    const segments = splitSpeechChunks(textOrSegments, 1800);
    if (segments.length === 0 || !this.isEnabled()) return;

    const seq = this.playbackSeq;

    if (this.mode === 'standard') {
      try {
        await this.playAudioSegments(segments, 0, language, seq);
        return;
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
    this.playSpeechSegments(segments, language, seq);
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

  async togglePlayPause(textOrSegments, language) {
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
    await this.speak(textOrSegments, language);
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
    if (this.prefetchAbort) {
      try {
        this.prefetchAbort.abort();
      } catch {
        // Ignore abort errors
      }
      this.prefetchAbort = null;
    }
    this.prefetchedSegments.clear();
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
