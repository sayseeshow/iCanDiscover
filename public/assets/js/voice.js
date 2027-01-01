import { apiPostForm, apiPostJson, apiPostTts } from './api.js';

export class VoiceController {
  constructor(mode = 'false') {
    this.mode = mode; // 'false' | 'standard' | 'live'
    this.liveWs = null;
    this.inactivityTimer = null;
  }

  isEnabled() {
    return this.mode === 'standard' || this.mode === 'live';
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
    if (!text) return;
    if (this.mode === 'standard') {
      try {
        const res = await apiPostTts({ text: text.slice(0, 1500), language });
        if (res.audioBlob) {
          const url = URL.createObjectURL(res.audioBlob);
          const audio = new Audio(url);
          audio.onended = () => URL.revokeObjectURL(url);
          await audio.play();
          return;
        }
      } catch {
        // Fallback to Web Speech Synthesis
      }
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text.slice(0, 1500));
      utter.lang = language === 'fr' ? 'fr-FR' : 'en-US';
      window.speechSynthesis.speak(utter);
    }
  }

  closeLive() {
    clearTimeout(this.inactivityTimer);
    if (this.liveWs) {
      this.liveWs.close();
      this.liveWs = null;
    }
  }
}
