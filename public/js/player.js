import { mediaUrl } from './api.js';

const dock = document.getElementById('audioDock');
const audio = document.getElementById('globalAudio');
const dockCover = document.getElementById('dockCover');
const dockCoverFallback = document.getElementById('dockCoverFallback');
const dockTitle = document.getElementById('dockTitle');
const dockArtist = document.getElementById('dockArtist');
const dockCurrentTime = document.getElementById('dockCurrentTime');
const dockDuration = document.getElementById('dockDuration');
const dockSeek = document.getElementById('dockSeek');
const dockVolume = document.getElementById('dockVolume');
const dockQueueLabel = document.getElementById('dockQueueLabel');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnPrevTrack = document.getElementById('btnPrevTrack');
const btnNextTrack = document.getElementById('btnNextTrack');
const btnCloseDock = document.getElementById('btnCloseDock');

let queue = [];
let currentIndex = 0;

function formatSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function loadCurrent() {
  const track = queue[currentIndex];
  if (!track) return;

  dock.classList.remove('hidden');
  document.body.classList.add('has-dock');

  dockTitle.textContent = track.title || 'Lagu';
  dockArtist.textContent = track.author_artist || track.owner_name || 'Artis';
  dockQueueLabel.textContent = `${currentIndex + 1} / ${queue.length}`;

  if (track.cover_key) {
    dockCover.src = mediaUrl(track.cover_key);
    dockCover.classList.remove('hidden');
    dockCoverFallback.classList.add('hidden');
  } else {
    dockCover.classList.add('hidden');
    dockCoverFallback.classList.remove('hidden');
  }

  audio.src = mediaUrl(track.r2_key);
  audio.volume = Number(dockVolume.value) || 0.85;
  audio.play().catch(() => {});
  btnPlayPause.innerHTML = '&#10074;&#10074;';
}

export function playTracks(tracks, startIndex = 0) {
  if (!Array.isArray(tracks) || tracks.length === 0) return;
  queue = tracks.filter((t) => t.media_type === 'audio' && t.r2_key);
  if (queue.length === 0) return;
  currentIndex = Math.max(0, Math.min(startIndex, queue.length - 1));
  loadCurrent();
}

export function initPlayer() {
  btnPlayPause.addEventListener('click', () => {
    if (!audio.src) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  });

  audio.addEventListener('play', () => {
    btnPlayPause.innerHTML = '&#10074;&#10074;';
  });
  audio.addEventListener('pause', () => {
    btnPlayPause.innerHTML = '&#9654;';
  });

  audio.addEventListener('timeupdate', () => {
    dockCurrentTime.textContent = formatSec(audio.currentTime);
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      dockDuration.textContent = formatSec(audio.duration);
      dockSeek.value = String((audio.currentTime / audio.duration) * 100);
    }
  });

  audio.addEventListener('ended', () => {
    if (currentIndex < queue.length - 1) {
      currentIndex += 1;
      loadCurrent();
    } else {
      btnPlayPause.innerHTML = '&#9654;';
    }
  });

  dockSeek.addEventListener('input', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = (Number(dockSeek.value) / 100) * audio.duration;
    }
  });

  dockVolume.addEventListener('input', () => {
    audio.volume = Number(dockVolume.value);
  });

  btnPrevTrack.addEventListener('click', () => {
    if (queue.length === 0) return;
    currentIndex = (currentIndex - 1 + queue.length) % queue.length;
    loadCurrent();
  });

  btnNextTrack.addEventListener('click', () => {
    if (queue.length === 0) return;
    currentIndex = (currentIndex + 1) % queue.length;
    loadCurrent();
  });

  btnCloseDock.addEventListener('click', () => {
    audio.pause();
    audio.removeAttribute('src');
    dock.classList.add('hidden');
    document.body.classList.remove('has-dock');
  });
}
