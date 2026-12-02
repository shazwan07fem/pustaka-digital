import { api, esc, formatBytes, formatDate, mediaUrl, toast } from './api.js';
import { initPlayer, playTracks } from './player.js';

const state = {
  user: null,
  view: 'explore',
  studioTab: 'upload',
  search: '',
  sort: 'newest',
  items: [],
  albums: [],
  soundtracks: [],
  profileData: null,
  adminData: null,
};

const viewRoot = document.getElementById('viewRoot');
const authActions = document.getElementById('authActions');
const navStudio = document.getElementById('navStudio');
const navAdmin = document.getElementById('navAdmin');
const btnQuickUpload = document.getElementById('btnQuickUpload');
const searchToolbar = document.getElementById('searchToolbar');
const searchInput = document.getElementById('searchInput');
const sortSelect = document.getElementById('sortSelect');
const modalBackdrop = document.getElementById('modalBackdrop');
const modalBody = document.getElementById('modalBody');

function openModal(html) {
  modalBody.innerHTML = html;
  modalBackdrop.classList.remove('hidden');
}

function closeModal() {
  modalBackdrop.classList.add('hidden');
  modalBody.innerHTML = '';
}

function setNav(view) {
  state.view = view;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === view);
  });
  const showSearch = ['explore', 'gallery', 'audio', 'pdf'].includes(view);
  searchToolbar.classList.toggle('hidden', !showSearch);
  renderCurrentView();
}

function renderTopbarAuth() {
  if (!state.user) {
    navStudio.classList.add('hidden');
    navAdmin.classList.add('hidden');
    btnQuickUpload.classList.add('hidden');
    authActions.innerHTML = `
      <button class="btn btn-ghost" id="btnOpenLogin" type="button">Log Masuk</button>
      <button class="btn btn-primary" id="btnOpenRegister" type="button">Daftar</button>
    `;
    document.getElementById('btnOpenLogin').onclick = () => showAuthModal('login');
    document.getElementById('btnOpenRegister').onclick = () => showAuthModal('register');
    return;
  }

  navStudio.classList.remove('hidden');
  btnQuickUpload.classList.remove('hidden');
  navAdmin.classList.toggle('hidden', state.user.role !== 'superadmin');

  const avatarHtml = state.user.avatar_key
    ? `<img src="${esc(mediaUrl(state.user.avatar_key))}" class="avatar-sm" alt="Avatar" />`
    : `<span class="avatar-sm">${esc((state.user.display_name || 'U')[0].toUpperCase())}</span>`;

  authActions.innerHTML = `
    <button class="user-pill" id="btnPillProfile" type="button">
      ${avatarHtml}
      <span>${esc(state.user.display_name)}</span>
      ${state.user.role === 'superadmin' ? '<span class="role-badge superadmin">Superadmin</span>' : ''}
    </button>
    <button class="btn btn-ghost btn-sm" id="btnLogout" type="button">Keluar</button>
  `;
  document.getElementById('btnPillProfile').onclick = () => setNav('studio');
  document.getElementById('btnLogout').onclick = logout;
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Abaikan ralat rangkaian
  }
  localStorage.removeItem('pustaka_token');
  state.user = null;
  renderTopbarAuth();
  if (state.view === 'studio' || state.view === 'admin') {
    setNav('explore');
  } else {
    renderCurrentView();
  }
  toast('Anda telah log keluar.', 'info');
}

function showAuthModal(mode = 'login') {
  const isReg = mode === 'register';
  openModal(`
    <h2 class="serif-title">${isReg ? 'Daftar Akaun Baru' : 'Log Masuk Pustaka'}</h2>
    <p style="color:var(--text-muted);margin-top:0;">
      ${isReg ? 'Muat naik galeri gambar, lagu soundtrack, dan buku PDF anda sendiri.' : 'Masuk untuk menyukai, komen, dan mengurus kandungan anda.'}
    </p>
    <form id="authForm">
      ${isReg ? `
        <div class="field">
          <label for="authUsername">Username</label>
          <input id="authUsername" name="username" required pattern="[a-z0-9_]{3,32}" placeholder="cth: ahmad_library" />
        </div>
        <div class="field">
          <label for="authDisplayName">Nama Paparan</label>
          <input id="authDisplayName" name="display_name" required placeholder="cth: Ahmad Razak" />
        </div>
        <div class="field">
          <label for="authEmail">Emel</label>
          <input id="authEmail" name="email" type="email" required placeholder="nama@emel.com" />
        </div>
      ` : `
        <div class="field">
          <label for="authIdentifier">Emel atau Username</label>
          <input id="authIdentifier" name="identifier" required placeholder="nama@emel.com atau username" />
        </div>
      `}
      <div class="field">
        <label for="authPassword">Kata Laluan</label>
        <input id="authPassword" name="password" type="password" required minlength="6" placeholder="Sekurang-kurangnya 6 aksara" />
      </div>
      <div style="display:flex;gap:0.6rem;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:1rem;">
        <button class="btn btn-primary" type="submit">${isReg ? 'Daftar Sekarang' : 'Log Masuk'}</button>
        <button class="btn btn-ghost" type="button" id="btnSwitchAuth">
          ${isReg ? 'Sudah ada akaun? Log masuk' : 'Belum ada akaun? Daftar'}
        </button>
      </div>
    </form>
  `);

  document.getElementById('btnSwitchAuth').onclick = () => showAuthModal(isReg ? 'login' : 'register');
  document.getElementById('authForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    try {
      const data = await api(isReg ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.token) localStorage.setItem('pustaka_token', data.token);
      state.user = data.user;
      renderTopbarAuth();
      closeModal();
      toast(`Selamat datang, ${data.user.display_name}!`, 'success');
      renderCurrentView();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

function mediaCardHtml(item) {
  const thumbUrl = item.media_type === 'image' ? mediaUrl(item.r2_key) : item.cover_key ? mediaUrl(item.cover_key) : '';
  const typeLabel = item.media_type === 'image' ? 'Galeri' : item.media_type === 'audio' ? 'Lagu' : 'PDF';
  const fallbackIcon = item.media_type === 'audio' ? '&#9835;' : item.media_type === 'pdf' ? '&#128214;' : '&#128247;';
  const sub = item.author_artist ? `${item.author_artist} • ${item.category}` : `${item.owner_name} • ${item.category}`;

  return `
    <article class="media-card" data-item-id="${esc(item.id)}">
      <div class="card-thumb" data-open-item="${esc(item.id)}">
        ${
          thumbUrl
            ? `<img src="${esc(thumbUrl)}" alt="${esc(item.title)}" loading="lazy" />`
            : `<div class="card-thumb-placeholder">${fallbackIcon}</div>`
        }
        <span class="type-badge">${typeLabel}</span>
      </div>
      <div class="card-body">
        <div class="card-title" data-open-item="${esc(item.id)}">${esc(item.title)}</div>
        <div class="card-sub">${esc(sub)}</div>
        <div class="card-footer">
          <div class="reaction-row">
            <button class="like-btn ${item.liked_by_me ? 'liked' : ''}" data-like-id="${esc(item.id)}" type="button">
              <span>${item.liked_by_me ? '&#10084;' : '&#9825;'}</span>
              <span class="like-count">${Number(item.like_count) || 0}</span>
            </button>
            <button class="like-btn" data-open-item="${esc(item.id)}" type="button">
              &#128172; ${Number(item.comment_count) || 0}
            </button>
          </div>
          ${
            item.media_type === 'audio'
              ? `<button class="btn btn-secondary btn-sm" data-play-single="${esc(item.id)}" type="button">&#9654; Main</button>`
              : `<button class="btn btn-ghost btn-sm" data-open-item="${esc(item.id)}" type="button">Buka</button>`
          }
        </div>
      </div>
    </article>
  `;
}

function bindMediaGridEvents(container, itemsList) {
  container.querySelectorAll('[data-open-item]').forEach((el) => {
    el.onclick = () => openItemDetail(el.dataset.openItem);
  });

  container.querySelectorAll('[data-play-single]').forEach((el) => {
    el.onclick = () => {
      const audioItems = itemsList.filter((i) => i.media_type === 'audio');
      const idx = audioItems.findIndex((i) => i.id === el.dataset.playSingle);
      if (idx >= 0) playTracks(audioItems, idx);
    };
  });

  container.querySelectorAll('[data-like-id]').forEach((btn) => {
    btn.onclick = async () => {
      if (!state.user) {
        toast('Sila log masuk untuk menyukai kandungan.', 'error');
        showAuthModal('login');
        return;
      }
      try {
        const res = await api(`/api/items/${btn.dataset.likeId}/like`, { method: 'POST' });
        btn.classList.toggle('liked', res.liked);
        btn.innerHTML = `<span>${res.liked ? '&#10084;' : '&#9825;'}</span><span class="like-count">${res.like_count}</span>`;
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });
}

async function openItemDetail(itemId) {
  try {
    const data = await api(`/api/items/${itemId}`);
    const item = data.item;
    const comments = data.comments || [];
    const canManage = state.user && (state.user.id === item.user_id || state.user.role === 'superadmin');
    const url = mediaUrl(item.r2_key);

    let previewHtml = '';
    if (item.media_type === 'image') {
      previewHtml = `<div class="detail-media-preview"><img src="${esc(url)}" alt="${esc(item.title)}" /></div>`;
    } else if (item.media_type === 'pdf') {
      previewHtml = `
        <div class="detail-media-preview">
          <iframe class="pdf-frame" src="${esc(url)}#toolbar=1" title="${esc(item.title)}"></iframe>
        </div>
        <div style="display:flex;gap:0.5rem;margin-bottom:1rem;flex-wrap:wrap;">
          <a class="btn btn-primary btn-sm" href="${esc(url)}" target="_blank" rel="noopener">Buka PDF Tab Baru</a>
          <a class="btn btn-secondary btn-sm" href="${esc(url)}" download="${esc(item.title)}.pdf">Muat Turun PDF</a>
        </div>
      `;
    } else if (item.media_type === 'audio') {
      previewHtml = `
        <div class="panel" style="margin-bottom:1rem;display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;">
          <div>
            <strong>&#9835; Fail Audio / Soundtrack</strong>
            <div style="color:var(--text-muted);font-size:0.84rem;">${esc(item.author_artist || item.owner_name)} &bull; ${formatBytes(item.file_size)}</div>
          </div>
          <button class="btn btn-primary" id="modalPlayAudio" type="button">&#9654; Main dalam Pemain</button>
        </div>
      `;
    }

    const renderCommentsHtml = (list) =>
      list.length === 0
        ? '<p style="color:var(--text-muted);font-size:0.88rem;">Belum ada komen. Jadilah yang pertama!</p>'
        : list
            .map((c) => {
              const canDel =
                state.user &&
                (state.user.id === c.user_id ||
                  state.user.id === item.user_id ||
                  state.user.role === 'superadmin');
              return `
                <div class="comment-item">
                  <div class="comment-head">
                    <span><strong>${esc(c.display_name)}</strong> (@${esc(c.username)}) ${c.role === 'superadmin' ? '<span class="role-badge superadmin">Superadmin</span>' : ''}</span>
                    <span>
                      ${esc(formatDate(c.created_at))}
                      ${canDel ? `<button class="btn btn-danger btn-sm" style="margin-left:0.4rem;padding:0.15rem 0.45rem;" data-del-comment="${esc(c.id)}" type="button">Padam</button>` : ''}
                    </span>
                  </div>
                  <div>${esc(c.body)}</div>
                </div>
              `;
            })
            .join('');

    openModal(`
      ${previewHtml}
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;">
        <div>
          <h2 style="margin-bottom:0.2rem;">${esc(item.title)}</h2>
          <div style="color:var(--text-muted);font-size:0.86rem;">
            Oleh <strong>${esc(item.author_artist || item.owner_name)}</strong> (@${esc(item.owner_username)})
            &bull; Kategori: ${esc(item.category)}
            ${item.album_title ? `&bull; Album: ${esc(item.album_title)}` : ''}
            &bull; ${formatBytes(item.file_size)}
          </div>
        </div>
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button class="like-btn ${item.liked_by_me ? 'liked' : ''}" id="modalLikeBtn" type="button">
            <span>${item.liked_by_me ? '&#10084;' : '&#9825;'}</span>
            <span>${Number(item.like_count) || 0}</span>
          </button>
          ${canManage ? `<button class="btn btn-secondary btn-sm" id="modalEditItem" type="button">Edit</button>` : ''}
          ${canManage ? `<button class="btn btn-danger btn-sm" id="modalDeleteItem" type="button">Padam</button>` : ''}
        </div>
      </div>
      ${item.description ? `<p style="margin:0.85rem 0 1.2rem;color:#d8d5ce;white-space:pre-wrap;">${esc(item.description)}</p>` : '<div style="height:0.75rem"></div>'}

      <hr style="border:none;border-top:1px solid var(--border);margin:1rem 0;" />
      <h3>Komen (${comments.length})</h3>
      ${
        state.user
          ? `
            <form id="commentForm" style="display:flex;gap:0.5rem;margin-bottom:0.8rem;">
              <input id="commentInput" required maxlength="2000" placeholder="Tulis komen anda..." />
              <button class="btn btn-primary" style="width:auto;white-space:nowrap;" type="submit">Hantar</button>
            </form>
          `
          : `<p style="color:var(--text-muted);font-size:0.86rem;">Sila <a href="#" id="loginFromComment" style="color:var(--accent);">log masuk</a> untuk menulis komen.</p>`
      }
      <div class="comment-list" id="commentList">${renderCommentsHtml(comments)}</div>
    `);

    const modalPlayAudio = document.getElementById('modalPlayAudio');
    if (modalPlayAudio) {
      modalPlayAudio.onclick = () => playTracks([item], 0);
    }

    const loginFromComment = document.getElementById('loginFromComment');
    if (loginFromComment) {
      loginFromComment.onclick = (e) => {
        e.preventDefault();
        showAuthModal('login');
      };
    }

    document.getElementById('modalLikeBtn').onclick = async () => {
      if (!state.user) {
        toast('Sila log masuk untuk menyukai kandungan.', 'error');
        return;
      }
      try {
        const res = await api(`/api/items/${item.id}/like`, { method: 'POST' });
        const btn = document.getElementById('modalLikeBtn');
        btn.classList.toggle('liked', res.liked);
        btn.innerHTML = `<span>${res.liked ? '&#10084;' : '&#9825;'}</span><span>${res.like_count}</span>`;
        renderCurrentView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    const commentForm = document.getElementById('commentForm');
    if (commentForm) {
      commentForm.onsubmit = async (e) => {
        e.preventDefault();
        const input = document.getElementById('commentInput');
        const body = input.value.trim();
        if (!body) return;
        try {
          await api(`/api/items/${item.id}/comments`, {
            method: 'POST',
            body: JSON.stringify({ body }),
          });
          input.value = '';
          toast('Komen berjaya dihantar.', 'success');
          openItemDetail(item.id);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    document.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/comments/${btn.dataset.delComment}`, { method: 'DELETE' });
          toast('Komen dipadam.', 'success');
          openItemDetail(item.id);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    const modalEdit = document.getElementById('modalEditItem');
    if (modalEdit) modalEdit.onclick = () => showEditItemModal(item);

    const modalDelete = document.getElementById('modalDeleteItem');
    if (modalDelete) {
      modalDelete.onclick = async () => {
        if (!confirm(`Padam "${item.title}" secara kekal dari R2 & pangkalan data?`)) return;
        try {
          await api(`/api/items/${item.id}`, { method: 'DELETE' });
          closeModal();
          toast('Kandungan berjaya dipadam.', 'success');
          renderCurrentView();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function showEditItemModal(item) {
  let albums = [];
  try {
    const res = await api('/api/albums?mine=true');
    albums = res.albums || [];
  } catch {
    albums = [];
  }

  openModal(`
    <h2>Edit Kandungan</h2>
    <form id="editItemForm">
      <div class="field">
        <label>Tajuk</label>
        <input name="title" required value="${esc(item.title)}" />
      </div>
      <div class="field">
        <label>Pengarang / Artis</label>
        <input name="author_artist" value="${esc(item.author_artist || '')}" />
      </div>
      <div class="field">
        <label>Kategori</label>
        <input name="category" value="${esc(item.category || 'Umum')}" />
      </div>
      <div class="field">
        <label>Album</label>
        <select name="album_id">
          <option value="">— Tiada Album —</option>
          ${albums
            .map(
              (a) =>
                `<option value="${esc(a.id)}" ${item.album_id === a.id ? 'selected' : ''}>${esc(a.title)} (${esc(a.album_type)})</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="field">
        <label>Penerangan</label>
        <textarea name="description" rows="4">${esc(item.description || '')}</textarea>
      </div>
      <div class="field" style="display:flex;align-items:center;gap:0.5rem;">
        <input type="checkbox" id="editIsPublic" name="is_public" style="width:auto;" ${item.is_public ? 'checked' : ''} />
        <label for="editIsPublic" style="margin:0;">Paparkan secara umum</label>
      </div>
      <div style="display:flex;gap:0.5rem;margin-top:1rem;">
        <button class="btn btn-primary" type="submit">Simpan Perubahan</button>
        <button class="btn btn-ghost" type="button" id="cancelEditBtn">Batal</button>
      </div>
    </form>
  `);

  document.getElementById('cancelEditBtn').onclick = () => openItemDetail(item.id);
  document.getElementById('editItemForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/api/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: fd.get('title'),
          author_artist: fd.get('author_artist'),
          category: fd.get('category'),
          album_id: fd.get('album_id') || null,
          description: fd.get('description'),
          is_public: document.getElementById('editIsPublic').checked,
        }),
      });
      toast('Kandungan dikemaskini.', 'success');
      openItemDetail(item.id);
      renderCurrentView();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

async function openSoundtrackModal(soundtrackId) {
  try {
    const data = await api(`/api/soundtracks/${soundtrackId}`);
    const st = data.soundtrack;
    const tracks = data.tracks || [];
    const canManage = state.user && (state.user.id === st.user_id || state.user.role === 'superadmin');

    let myAudioItems = [];
    if (canManage) {
      const audioRes = await api('/api/items?type=audio&limit=100');
      myAudioItems = audioRes.items || [];
    }

    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;">
        <div>
          <span class="role-badge">Soundtrack</span>
          <h2 class="serif-title" style="margin-top:0.35rem;">${esc(st.title)}</h2>
          <p style="color:var(--text-muted);margin:0;">Oleh ${esc(st.owner_name)} (@${esc(st.owner_username)}) &bull; ${tracks.length} lagu</p>
        </div>
        <div style="display:flex;gap:0.5rem;">
          ${tracks.length > 0 ? `<button class="btn btn-primary" id="btnPlaySoundtrack" type="button">&#9654; Main Semua</button>` : ''}
          ${canManage ? `<button class="btn btn-danger btn-sm" id="btnDeleteSoundtrack" type="button">Padam Soundtrack</button>` : ''}
        </div>
      </div>
      ${st.description ? `<p style="margin:0.8rem 0;color:#d8d5ce;">${esc(st.description)}</p>` : ''}

      <div class="track-list" style="margin-top:1rem;">
        ${
          tracks.length === 0
            ? '<div class="empty-state">Tiada lagu dalam soundtrack ini lagi.</div>'
            : tracks
                .map(
                  (t, idx) => `
                  <div class="track-row">
                    <div class="track-row-left">
                      <button class="btn btn-secondary btn-sm" data-play-st-idx="${idx}" type="button">&#9654;</button>
                      <div>
                        <strong>${idx + 1}. ${esc(t.title)}</strong>
                        <small>${esc(t.author_artist || t.owner_name)}</small>
                      </div>
                    </div>
                    <div style="display:flex;gap:0.4rem;">
                      <button class="btn btn-ghost btn-sm" data-view-track="${esc(t.id)}" type="button">Komen</button>
                      ${canManage ? `<button class="btn btn-danger btn-sm" data-remove-track="${esc(t.id)}" type="button">Buang</button>` : ''}
                    </div>
                  </div>
                `
                )
                .join('')
        }
      </div>

      ${
        canManage
          ? `
            <div class="panel" style="margin-top:1.2rem;">
              <h3 style="font-size:1rem;">Tambah Lagu ke Soundtrack</h3>
              <form id="addTrackToStForm" style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                <select name="media_id" style="flex:1;min-width:220px;" required>
                  <option value="">— Pilih lagu —</option>
                  ${myAudioItems
                    .filter((m) => !tracks.some((t) => t.id === m.id))
                    .map((m) => `<option value="${esc(m.id)}">${esc(m.title)} (${esc(m.author_artist || m.owner_name)})</option>`)
                    .join('')}
                </select>
                <button class="btn btn-primary" style="width:auto;" type="submit">+ Tambah</button>
              </form>
            </div>
          `
          : ''
      }
    `);

    const playAll = document.getElementById('btnPlaySoundtrack');
    if (playAll) playAll.onclick = () => playTracks(tracks, 0);

    document.querySelectorAll('[data-play-st-idx]').forEach((btn) => {
      btn.onclick = () => playTracks(tracks, Number(btn.dataset.playStIdx));
    });
    document.querySelectorAll('[data-view-track]').forEach((btn) => {
      btn.onclick = () => openItemDetail(btn.dataset.viewTrack);
    });
    document.querySelectorAll('[data-remove-track]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/soundtracks/${soundtrackId}/tracks/${btn.dataset.removeTrack}`, {
            method: 'DELETE',
          });
          toast('Lagu dikeluarkan daripada soundtrack.', 'success');
          openSoundtrackModal(soundtrackId);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    const addForm = document.getElementById('addTrackToStForm');
    if (addForm) {
      addForm.onsubmit = async (e) => {
        e.preventDefault();
        const mediaId = new FormData(e.target).get('media_id');
        if (!mediaId) return;
        try {
          await api(`/api/soundtracks/${soundtrackId}/tracks`, {
            method: 'POST',
            body: JSON.stringify({ media_id: mediaId }),
          });
          toast('Lagu ditambah ke soundtrack.', 'success');
          openSoundtrackModal(soundtrackId);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const delSt = document.getElementById('btnDeleteSoundtrack');
    if (delSt) {
      delSt.onclick = async () => {
        if (!confirm(`Padam soundtrack "${st.title}"?`)) return;
        try {
          await api(`/api/soundtracks/${soundtrackId}`, { method: 'DELETE' });
          closeModal();
          toast('Soundtrack dipadam.', 'success');
          renderCurrentView();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function openAlbumModal(albumId) {
  try {
    const data = await api(`/api/albums/${albumId}`);
    const album = data.album;
    const items = data.items || [];
    const canManage = state.user && (state.user.id === album.user_id || state.user.role === 'superadmin');

    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;margin-bottom:1rem;">
        <div>
          <span class="role-badge">${esc(album.album_type)}</span>
          <h2 class="serif-title" style="margin-top:0.35rem;">${esc(album.title)}</h2>
          <p style="color:var(--text-muted);margin:0;">Oleh ${esc(album.owner_name)} &bull; ${items.length} item</p>
        </div>
        ${canManage ? `<button class="btn btn-danger btn-sm" id="btnDeleteAlbum" type="button">Padam Album</button>` : ''}
      </div>
      ${album.description ? `<p style="color:#d8d5ce;margin-bottom:1rem;">${esc(album.description)}</p>` : ''}
      <div class="media-grid" id="albumItemsGrid">
        ${items.length === 0 ? '<div class="empty-state">Album ini masih kosong.</div>' : items.map(mediaCardHtml).join('')}
      </div>
    `);

    bindMediaGridEvents(document.getElementById('albumItemsGrid'), items);

    const delAlb = document.getElementById('btnDeleteAlbum');
    if (delAlb) {
      delAlb.onclick = async () => {
        if (!confirm(`Padam album "${album.title}"? Kandungan di dalamnya tidak akan dipadam.`)) return;
        try {
          await api(`/api/albums/${albumId}`, { method: 'DELETE' });
          closeModal();
          toast('Album dipadam.', 'success');
          renderCurrentView();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function renderExploreView() {
  viewRoot.innerHTML = '<p style="color:var(--text-muted);">Memuatkan pustaka...</p>';
  const q = encodeURIComponent(state.search);
  const sort = encodeURIComponent(state.sort);

  const [itemsRes, stRes, albRes] = await Promise.all([
    api(`/api/items?q=${q}&sort=${sort}&limit=48`),
    api('/api/soundtracks'),
    api('/api/albums'),
  ]);

  const items = itemsRes.items || [];
  const soundtracks = stRes.soundtracks || [];
  const albums = albRes.albums || [];

  const images = items.filter((i) => i.media_type === 'image');
  const audios = items.filter((i) => i.media_type === 'audio');
  const pdfs = items.filter((i) => i.media_type === 'pdf');

  viewRoot.innerHTML = `
    <section class="hero-banner">
      <div>
        <h1 class="serif-title">Arkib Galeri, Soundtrack &amp; Buku PDF</h1>
        <p>Perpustakaan digital komuniti dikuasakan oleh Cloudflare R2 &amp; Neon PostgreSQL. Kongsi karya visual, lagu soundtrack, dan dokumen PDF.</p>
        <div style="display:flex;gap:0.6rem;flex-wrap:wrap;">
          <button class="btn btn-primary" data-go="gallery" type="button">Lihat Galeri</button>
          <button class="btn btn-secondary" data-go="audio" type="button">Dengar Soundtrack</button>
          <button class="btn btn-secondary" data-go="pdf" type="button">Baca Buku PDF</button>
        </div>
      </div>
      <div class="hero-stats">
        <div class="stat-chip"><strong>${images.length}</strong><span>Gambar Galeri</span></div>
        <div class="stat-chip"><strong>${audios.length}</strong><span>Lagu Audio</span></div>
        <div class="stat-chip"><strong>${pdfs.length}</strong><span>Buku PDF</span></div>
        <div class="stat-chip"><strong>${soundtracks.length + albums.length}</strong><span>Koleksi</span></div>
      </div>
    </section>

    <div class="section-head">
      <h2>Koleksi Soundtrack</h2>
      <button class="btn btn-ghost btn-sm" data-go="audio" type="button">Semua Lagu &rarr;</button>
    </div>
    <div class="soundtrack-grid" id="exploreStGrid">
      ${
        soundtracks.length === 0
          ? '<div class="empty-state">Belum ada soundtrack dicipta.</div>'
          : soundtracks
              .slice(0, 6)
              .map(
                (s) => `
              <div class="soundtrack-card" data-open-st="${esc(s.id)}">
                ${
                  s.resolved_cover_key
                    ? `<img class="st-cover" src="${esc(mediaUrl(s.resolved_cover_key))}" alt="${esc(s.title)}" />`
                    : `<div class="st-cover">&#9835;</div>`
                }
                <div>
                  <strong>${esc(s.title)}</strong>
                  <div style="color:var(--text-muted);font-size:0.82rem;">${s.track_count} lagu &bull; ${esc(s.owner_name)}</div>
                </div>
              </div>
            `
              )
              .join('')
      }
    </div>

    <div class="section-head">
      <h2>Kandungan Terkini</h2>
    </div>
    <div class="media-grid" id="exploreMediaGrid">
      ${items.length === 0 ? '<div class="empty-state">Tiada kandungan sepadan ditemui.</div>' : items.map(mediaCardHtml).join('')}
    </div>
  `;

  viewRoot.querySelectorAll('[data-go]').forEach((el) => {
    el.onclick = () => setNav(el.dataset.go);
  });
  viewRoot.querySelectorAll('[data-open-st]').forEach((el) => {
    el.onclick = () => openSoundtrackModal(el.dataset.openSt);
  });
  bindMediaGridEvents(document.getElementById('exploreMediaGrid'), items);
}

async function renderTypedView(mediaType, heading, subtitle) {
  viewRoot.innerHTML = '<p style="color:var(--text-muted);">Memuatkan...</p>';
  const q = encodeURIComponent(state.search);
  const sort = encodeURIComponent(state.sort);

  const requests = [api(`/api/items?type=${mediaType}&q=${q}&sort=${sort}&limit=60`)];
  if (mediaType === 'audio') requests.push(api('/api/soundtracks'));
  const [itemsRes, stRes] = await Promise.all(requests);
  const items = itemsRes.items || [];
  const soundtracks = stRes?.soundtracks || [];

  viewRoot.innerHTML = `
    <div style="margin-bottom:1.25rem;display:flex;justify-content:space-between;align-items:flex-end;gap:1rem;flex-wrap:wrap;">
      <div>
        <h1 class="serif-title">${esc(heading)}</h1>
        <p style="color:var(--text-muted);margin:0;">${esc(subtitle)}</p>
      </div>
      ${
        mediaType === 'audio' && items.length > 0
          ? `<button class="btn btn-primary" id="btnPlayAllAudio" type="button">&#9654; Main Semua Lagu (${items.length})</button>`
          : ''
      }
    </div>

    ${
      mediaType === 'audio'
        ? `
          <div class="section-head"><h2>Senarai Soundtrack</h2></div>
          <div class="soundtrack-grid" style="margin-bottom:1.5rem;">
            ${
              soundtracks.length === 0
                ? '<div class="empty-state">Belum ada soundtrack. Cipta satu di Profil &amp; Studio!</div>'
                : soundtracks
                    .map(
                      (s) => `
                    <div class="soundtrack-card" data-open-st="${esc(s.id)}">
                      ${
                        s.resolved_cover_key
                          ? `<img class="st-cover" src="${esc(mediaUrl(s.resolved_cover_key))}" alt="${esc(s.title)}" />`
                          : `<div class="st-cover">&#9835;</div>`
                      }
                      <div>
                        <strong>${esc(s.title)}</strong>
                        <div style="color:var(--text-muted);font-size:0.82rem;">${s.track_count} lagu &bull; ${esc(s.owner_name)}</div>
                      </div>
                    </div>
                  `
                    )
                    .join('')
            }
          </div>
          <div class="section-head"><h2>Semua Lagu</h2></div>
        `
        : ''
    }

    <div class="media-grid" id="typedMediaGrid">
      ${items.length === 0 ? '<div class="empty-state">Tiada item dalam kategori ini lagi.</div>' : items.map(mediaCardHtml).join('')}
    </div>
  `;

  const btnPlayAll = document.getElementById('btnPlayAllAudio');
  if (btnPlayAll) btnPlayAll.onclick = () => playTracks(items, 0);

  viewRoot.querySelectorAll('[data-open-st]').forEach((el) => {
    el.onclick = () => openSoundtrackModal(el.dataset.openSt);
  });
  bindMediaGridEvents(document.getElementById('typedMediaGrid'), items);
}

async function renderAlbumsView() {
  viewRoot.innerHTML = '<p style="color:var(--text-muted);">Memuatkan album...</p>';
  const res = await api('/api/albums');
  const albums = res.albums || [];

  viewRoot.innerHTML = `
    <div style="margin-bottom:1.25rem;">
      <h1 class="serif-title">Koleksi Album</h1>
      <p style="color:var(--text-muted);margin:0;">Himpunan gambar galeri, album muzik, dan koleksi bercampur.</p>
    </div>
    <div class="media-grid">
      ${
        albums.length === 0
          ? '<div class="empty-state">Belum ada album dicipta.</div>'
          : albums
              .map(
                (a) => `
              <article class="media-card" data-open-album="${esc(a.id)}" style="cursor:pointer;">
                <div class="card-thumb">
                  ${
                    a.resolved_cover_key
                      ? `<img src="${esc(mediaUrl(a.resolved_cover_key))}" alt="${esc(a.title)}" loading="lazy" />`
                      : `<div class="card-thumb-placeholder">&#128193;</div>`
                  }
                  <span class="type-badge">${esc(a.album_type)}</span>
                </div>
                <div class="card-body">
                  <div class="card-title">${esc(a.title)}</div>
                  <div class="card-sub">${a.item_count} kandungan &bull; ${esc(a.owner_name)}</div>
                </div>
              </article>
            `
              )
              .join('')
      }
    </div>
  `;

  viewRoot.querySelectorAll('[data-open-album]').forEach((el) => {
    el.onclick = () => openAlbumModal(el.dataset.openAlbum);
  });
}

async function renderStudioView() {
  if (!state.user) {
    setNav('explore');
    return;
  }
  viewRoot.innerHTML = '<p style="color:var(--text-muted);">Memuatkan Profil &amp; Studio...</p>';
  const data = await api('/api/profile');
  state.profileData = data;
  const { user, stats, items, albums, soundtracks } = data;
  state.user = user;

  const avatarHtml = user.avatar_key
    ? `<img src="${esc(mediaUrl(user.avatar_key))}" style="width:68px;height:68px;border-radius:50%;object-fit:cover;border:2px solid var(--accent);" alt="Avatar" />`
    : `<div class="avatar-sm" style="width:68px;height:68px;font-size:1.5rem;">${esc(user.display_name[0].toUpperCase())}</div>`;

  viewRoot.innerHTML = `
    <section class="hero-banner">
      <div style="display:flex;align-items:center;gap:1rem;">
        ${avatarHtml}
        <div>
          <h1 class="serif-title" style="margin-bottom:0.1rem;">${esc(user.display_name)}</h1>
          <div style="color:var(--text-muted);font-size:0.88rem;">
            @${esc(user.username)} &bull; ${esc(user.email)}
            ${user.role === 'superadmin' ? '<span class="role-badge superadmin">Superadmin</span>' : ''}
          </div>
          ${user.bio ? `<p style="margin:0.4rem 0 0;">${esc(user.bio)}</p>` : ''}
        </div>
      </div>
      <div class="hero-stats">
        <div class="stat-chip"><strong>${stats.total_items}</strong><span>Kandungan</span></div>
        <div class="stat-chip"><strong>${stats.total_albums}</strong><span>Album</span></div>
        <div class="stat-chip"><strong>${stats.total_soundtracks}</strong><span>Soundtrack</span></div>
      </div>
    </section>

    <div class="tabs">
      <button class="tab-btn ${state.studioTab === 'upload' ? 'active' : ''}" data-studio-tab="upload" type="button">Muat Naik Kandungan</button>
      <button class="tab-btn ${state.studioTab === 'items' ? 'active' : ''}" data-studio-tab="items" type="button">Urus Kandungan (${items.length})</button>
      <button class="tab-btn ${state.studioTab === 'collections' ? 'active' : ''}" data-studio-tab="collections" type="button">Album &amp; Soundtrack</button>
      <button class="tab-btn ${state.studioTab === 'settings' ? 'active' : ''}" data-studio-tab="settings" type="button">Edit Profil</button>
    </div>

    <div id="studioTabBody"></div>
  `;

  viewRoot.querySelectorAll('[data-studio-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.studioTab = btn.dataset.studioTab;
      renderStudioView();
    };
  });

  const body = document.getElementById('studioTabBody');

  if (state.studioTab === 'upload') {
    body.innerHTML = `
      <div class="panel" style="max-width:740px;">
        <h2>Muat Naik ke Cloudflare R2</h2>
        <p style="color:var(--text-muted);font-size:0.86rem;margin-top:0;">Pilih Gambar Galeri, Lagu Audio (MP3/WAV/OGG/M4A), atau Buku/Dokumen PDF.</p>
        <form id="uploadForm">
          <div class="panel-grid">
            <div class="field">
              <label>Jenis Kandungan</label>
              <select name="media_type" id="upMediaType">
                <option value="image">Gambar Galeri</option>
                <option value="audio">Lagu / Soundtrack Audio</option>
                <option value="pdf">Buku / Dokumen PDF</option>
              </select>
            </div>
            <div class="field">
              <label>Kategori</label>
              <input name="category" value="Umum" placeholder="cth: Alam, Lo-fi, Teknologi" />
            </div>
          </div>

          <div class="field">
            <label>Fail Utama *</label>
            <input type="file" name="file" id="upMainFile" required accept="image/*,audio/*,application/pdf" />
          </div>

          <div class="field">
            <label>Gambar Kulit / Cover (Pilihan — untuk Lagu atau Buku PDF)</label>
            <input type="file" name="cover" accept="image/*" />
          </div>

          <div class="panel-grid">
            <div class="field">
              <label>Tajuk *</label>
              <input name="title" required placeholder="Tajuk karya / lagu / buku" />
            </div>
            <div class="field">
              <label>Pengarang / Artis</label>
              <input name="author_artist" value="${esc(user.display_name)}" />
            </div>
          </div>

          <div class="panel-grid">
            <div class="field">
              <label>Masukkan ke Album (Pilihan)</label>
              <select name="album_id">
                <option value="">— Tiada Album —</option>
                ${albums.map((a) => `<option value="${esc(a.id)}">${esc(a.title)} (${esc(a.album_type)})</option>`).join('')}
              </select>
            </div>
            <div class="field" id="upSoundtrackWrap">
              <label>Masukkan ke Soundtrack (Lagu Sahaja)</label>
              <select name="soundtrack_id">
                <option value="">— Tiada Soundtrack —</option>
                ${soundtracks.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="field">
            <label>Penerangan</label>
            <textarea name="description" rows="3" placeholder="Sinopsis buku, catatan lagu, atau cerita gambar..."></textarea>
          </div>

          <div class="field" style="display:flex;align-items:center;gap:0.5rem;">
            <input type="checkbox" id="upIsPublic" name="is_public" value="true" checked style="width:auto;" />
            <label for="upIsPublic" style="margin:0;">Jadikan kandungan ini umum (boleh dilihat semua pengguna)</label>
          </div>

          <button class="btn btn-primary" id="btnSubmitUpload" type="submit">Muat Naik Sekarang</button>
        </form>
      </div>
    `;

    const typeSel = document.getElementById('upMediaType');
    const stWrap = document.getElementById('upSoundtrackWrap');
    const toggleSt = () => stWrap.classList.toggle('hidden', typeSel.value !== 'audio');
    typeSel.onchange = toggleSt;
    toggleSt();

    document.getElementById('uploadForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnSubmitUpload');
      btn.disabled = true;
      btn.textContent = 'Sedang memuat naik...';
      try {
        const fd = new FormData(e.target);
        fd.set('is_public', document.getElementById('upIsPublic').checked ? 'true' : 'false');
        await api('/api/upload', { method: 'POST', body: fd });
        toast('Kandungan berjaya dimuat naik ke R2!', 'success');
        state.studioTab = 'items';
        renderStudioView();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Muat Naik Sekarang';
      }
    };
  } else if (state.studioTab === 'items') {
    body.innerHTML =
      items.length === 0
        ? '<div class="empty-state">Anda belum memuat naik sebarang kandungan lagi.</div>'
        : `
          <div class="table-wrap panel">
            <table>
              <thead>
                <tr>
                  <th>Tajuk</th>
                  <th>Jenis</th>
                  <th>Album</th>
                  <th>Saiz</th>
                  <th>Status</th>
                  <th>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                ${items
                  .map(
                    (it) => `
                  <tr>
                    <td><strong>${esc(it.title)}</strong><br><small style="color:var(--text-muted);">${esc(it.category)}</small></td>
                    <td>${esc(it.media_type)}</td>
                    <td>${esc(it.album_title || '—')}</td>
                    <td>${formatBytes(it.file_size)}</td>
                    <td>${it.is_public ? 'Umum' : 'Peribadi'}</td>
                    <td style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      <button class="btn btn-ghost btn-sm" data-open-item="${esc(it.id)}" type="button">Lihat</button>
                      <button class="btn btn-secondary btn-sm" data-edit-item="${esc(it.id)}" type="button">Edit</button>
                      <button class="btn btn-danger btn-sm" data-del-item="${esc(it.id)}" type="button">Padam</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;

    body.querySelectorAll('[data-open-item]').forEach((b) => {
      b.onclick = () => openItemDetail(b.dataset.openItem);
    });
    body.querySelectorAll('[data-edit-item]').forEach((b) => {
      b.onclick = () => {
        const target = items.find((i) => i.id === b.dataset.editItem);
        if (target) showEditItemModal(target);
      };
    });
    body.querySelectorAll('[data-del-item]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Padam kandungan ini secara kekal?')) return;
        try {
          await api(`/api/items/${b.dataset.delItem}`, { method: 'DELETE' });
          toast('Kandungan dipadam.', 'success');
          renderStudioView();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  } else if (state.studioTab === 'collections') {
    body.innerHTML = `
      <div class="panel-grid">
        <div class="panel">
          <h3>Cipta Album Baru</h3>
          <form id="createAlbumForm">
            <div class="field"><label>Tajuk Album *</label><input name="title" required placeholder="cth: Kembara Gunung 2026" /></div>
            <div class="field">
              <label>Jenis Album</label>
              <select name="album_type">
                <option value="gallery">Galeri Gambar</option>
                <option value="music">Album Muzik</option>
                <option value="mixed">Bercampur</option>
              </select>
            </div>
            <div class="field"><label>Kulit Album (Pilihan)</label><input type="file" name="cover" accept="image/*" /></div>
            <div class="field"><label>Penerangan</label><textarea name="description" rows="2"></textarea></div>
            <button class="btn btn-primary" type="submit">+ Cipta Album</button>
          </form>

          <h4 style="margin-top:1.4rem;">Album Anda (${albums.length})</h4>
          <div class="track-list">
            ${
              albums.length === 0
                ? '<p style="color:var(--text-muted);font-size:0.86rem;">Tiada album.</p>'
                : albums
                    .map(
                      (a) => `
                  <div class="track-row">
                    <div>
                      <strong>${esc(a.title)}</strong>
                      <small style="color:var(--text-muted);">${esc(a.album_type)} &bull; ${a.item_count} item</small>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-open-album="${esc(a.id)}" type="button">Urus</button>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>

        <div class="panel">
          <h3>Cipta Soundtrack Baru</h3>
          <form id="createStForm">
            <div class="field"><label>Tajuk Soundtrack *</label><input name="title" required placeholder="cth: Malam Hujan Lo-Fi" /></div>
            <div class="field"><label>Kulit Soundtrack (Pilihan)</label><input type="file" name="cover" accept="image/*" /></div>
            <div class="field"><label>Penerangan</label><textarea name="description" rows="2"></textarea></div>
            <button class="btn btn-primary" type="submit">+ Cipta Soundtrack</button>
          </form>

          <h4 style="margin-top:1.4rem;">Soundtrack Anda (${soundtracks.length})</h4>
          <div class="track-list">
            ${
              soundtracks.length === 0
                ? '<p style="color:var(--text-muted);font-size:0.86rem;">Tiada soundtrack.</p>'
                : soundtracks
                    .map(
                      (s) => `
                  <div class="track-row">
                    <div>
                      <strong>${esc(s.title)}</strong>
                      <small style="color:var(--text-muted);">${s.track_count} lagu</small>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-open-st="${esc(s.id)}" type="button">Urus Lagu</button>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    document.getElementById('createAlbumForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/albums', { method: 'POST', body: new FormData(e.target) });
        toast('Album berjaya dicipta!', 'success');
        renderStudioView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    document.getElementById('createStForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/soundtracks', { method: 'POST', body: new FormData(e.target) });
        toast('Soundtrack berjaya dicipta!', 'success');
        renderStudioView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    body.querySelectorAll('[data-open-album]').forEach((b) => {
      b.onclick = () => openAlbumModal(b.dataset.openAlbum);
    });
    body.querySelectorAll('[data-open-st]').forEach((b) => {
      b.onclick = () => openSoundtrackModal(b.dataset.openSt);
    });
  } else if (state.studioTab === 'settings') {
    body.innerHTML = `
      <div class="panel-grid">
        <div class="panel">
          <h3>Edit Maklumat Profil</h3>
          <form id="profileForm">
            <div class="field"><label>Nama Paparan</label><input name="display_name" required value="${esc(user.display_name)}" /></div>
            <div class="field"><label>Bio</label><textarea name="bio" rows="3">${esc(user.bio || '')}</textarea></div>
            <div class="field"><label>Tukar Gambar Avatar (Pilihan)</label><input type="file" name="avatar" accept="image/*" /></div>
            <button class="btn btn-primary" type="submit">Simpan Profil</button>
          </form>
        </div>

        ${
          user.role !== 'superadmin'
            ? `
            <div class="panel">
              <h3>Tuntut Peranan Superadmin</h3>
              <p style="color:var(--text-muted);font-size:0.86rem;">Jika anda pemilik sistem dan akaun ini belum dinaik taraf, masukkan kunci rahsia <code>SUPERADMIN_SETUP_KEY</code>.</p>
              <form id="claimSuperadminForm">
                <div class="field"><label>Kunci Setup Superadmin</label><input name="setup_key" type="password" required /></div>
                <button class="btn btn-secondary" type="submit">Sahkan Superadmin</button>
              </form>
            </div>
          `
            : ''
        }
      </div>
    `;

    document.getElementById('profileForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/profile', { method: 'PATCH', body: new FormData(e.target) });
        state.user = res.user;
        renderTopbarAuth();
        toast('Profil berjaya dikemaskini!', 'success');
        renderStudioView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    const claimForm = document.getElementById('claimSuperadminForm');
    if (claimForm) {
      claimForm.onsubmit = async (e) => {
        e.preventDefault();
        const setupKey = new FormData(e.target).get('setup_key');
        try {
          const res = await api('/api/auth/claim-superadmin', {
            method: 'POST',
            body: JSON.stringify({ setup_key: setupKey }),
          });
          if (res.token) localStorage.setItem('pustaka_token', res.token);
          state.user = res.user;
          renderTopbarAuth();
          toast('Tahniah! Akaun anda kini Superadmin.', 'success');
          renderStudioView();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  }
}

async function renderAdminView() {
  if (!state.user || state.user.role !== 'superadmin') {
    setNav('explore');
    return;
  }
  viewRoot.innerHTML = '<p style="color:var(--text-muted);">Memuatkan panel Superadmin...</p>';
  const [overview, usersRes] = await Promise.all([
    api('/api/admin/overview'),
    api('/api/admin/users'),
  ]);
  const s = overview.stats;
  const users = usersRes.users || [];
  const recent = overview.recent_items || [];

  viewRoot.innerHTML = `
    <div style="margin-bottom:1.25rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;">
      <div>
        <h1 class="serif-title">Panel Kawalan Superadmin</h1>
        <p style="color:var(--text-muted);margin:0;">Urus pengguna, moderasi kandungan R2, dan pantau statistik pangkalan data Neon.</p>
      </div>
      <button class="btn btn-secondary btn-sm" id="btnVerifyDb" type="button">Sahkan Skema Neon</button>
    </div>

    <div class="hero-stats" style="margin-bottom:1.5rem;">
      <div class="stat-chip"><strong>${s.total_users}</strong><span>Pengguna</span></div>
      <div class="stat-chip"><strong>${s.total_items}</strong><span>Jumlah Media</span></div>
      <div class="stat-chip"><strong>${formatBytes(s.total_storage_bytes)}</strong><span>Storan R2</span></div>
      <div class="stat-chip"><strong>${s.total_albums}</strong><span>Album</span></div>
      <div class="stat-chip"><strong>${s.total_soundtracks}</strong><span>Soundtrack</span></div>
      <div class="stat-chip"><strong>${s.total_likes} / ${s.total_comments}</strong><span>Like / Komen</span></div>
    </div>

    <div class="panel" style="margin-bottom:1.5rem;">
      <h2>Pengurusan Pengguna (${users.length})</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Pengguna</th>
              <th>Emel</th>
              <th>Peranan</th>
              <th>Status</th>
              <th>Kandungan</th>
              <th>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            ${users
              .map(
                (u) => `
              <tr>
                <td><strong>${esc(u.display_name)}</strong><br><small style="color:var(--text-muted);">@${esc(u.username)}</small></td>
                <td>${esc(u.email)}</td>
                <td><span class="role-badge ${u.role === 'superadmin' ? 'superadmin' : ''}">${esc(u.role)}</span></td>
                <td>${u.is_active ? 'Aktif' : 'Disekat'}</td>
                <td>${u.item_count} fail &bull; ${u.album_count} album &bull; ${u.soundtrack_count} ST</td>
                <td style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                  ${
                    u.id !== state.user.id
                      ? `
                        <button class="btn btn-secondary btn-sm" data-toggle-role="${esc(u.id)}" data-next-role="${u.role === 'superadmin' ? 'user' : 'superadmin'}" type="button">
                          ${u.role === 'superadmin' ? 'Turun User' : 'Jadikan Admin'}
                        </button>
                        <button class="btn btn-ghost btn-sm" data-toggle-active="${esc(u.id)}" data-next-active="${!u.is_active}" type="button">
                          ${u.is_active ? 'Sekat' : 'Aktifkan'}
                        </button>
                        <button class="btn btn-danger btn-sm" data-del-user="${esc(u.id)}" type="button">Padam</button>
                      `
                      : '<small style="color:var(--text-muted);">Akaun anda</small>'
                  }
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel">
      <h2>Moderasi Kandungan Terkini</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tajuk</th>
              <th>Jenis</th>
              <th>Pemilik</th>
              <th>Saiz</th>
              <th>Status</th>
              <th>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            ${recent
              .map(
                (it) => `
              <tr>
                <td><strong>${esc(it.title)}</strong></td>
                <td>${esc(it.media_type)}</td>
                <td>@${esc(it.username)}</td>
                <td>${formatBytes(it.file_size)}</td>
                <td>${it.is_public ? 'Umum' : 'Peribadi'}</td>
                <td style="display:flex;gap:0.35rem;">
                  <button class="btn btn-ghost btn-sm" data-open-item="${esc(it.id)}" type="button">Buka</button>
                  <button class="btn btn-danger btn-sm" data-admin-del-item="${esc(it.id)}" type="button">Padam</button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btnVerifyDb').onclick = async () => {
    try {
      const res = await api('/api/admin/init-db', { method: 'POST' });
      toast(res.message, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  viewRoot.querySelectorAll('[data-toggle-role]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.toggleRole}`, {
          method: 'PATCH',
          body: JSON.stringify({ role: btn.dataset.nextRole }),
        });
        toast('Peranan pengguna dikemaskini.', 'success');
        renderAdminView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  viewRoot.querySelectorAll('[data-toggle-active]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.toggleActive}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_active: btn.dataset.nextActive === 'true' }),
        });
        toast('Status pengguna dikemaskini.', 'success');
        renderAdminView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  viewRoot.querySelectorAll('[data-del-user]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Padam pengguna ini dan semua fail miliknya dari R2?')) return;
      try {
        await api(`/api/admin/users/${btn.dataset.delUser}`, { method: 'DELETE' });
        toast('Pengguna berjaya dipadam.', 'success');
        renderAdminView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  viewRoot.querySelectorAll('[data-open-item]').forEach((btn) => {
    btn.onclick = () => openItemDetail(btn.dataset.openItem);
  });

  viewRoot.querySelectorAll('[data-admin-del-item]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Padam kandungan ini secara kekal?')) return;
      try {
        await api(`/api/items/${btn.dataset.adminDelItem}`, { method: 'DELETE' });
        toast('Kandungan dipadam.', 'success');
        renderAdminView();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });
}

async function renderCurrentView() {
  try {
    if (state.view === 'explore') await renderExploreView();
    else if (state.view === 'gallery')
      await renderTypedView('image', 'Galeri Gambar', 'Koleksi fotografi, ilustrasi, dan karya seni visual.');
    else if (state.view === 'audio')
      await renderTypedView('audio', 'Soundtrack & Lagu', 'Strim audio berkualiti terus dari Cloudflare R2.');
    else if (state.view === 'pdf')
      await renderTypedView('pdf', 'Buku & Dokumen PDF', 'Baca terus dalam pelayar atau muat turun rujukan.');
    else if (state.view === 'albums') await renderAlbumsView();
    else if (state.view === 'studio') await renderStudioView();
    else if (state.view === 'admin') await renderAdminView();
  } catch (err) {
    viewRoot.innerHTML = `<div class="empty-state">Gagal memuatkan paparan: ${esc(err.message)}</div>`;
  }
}

async function bootstrap() {
  initPlayer();

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.onclick = () => setNav(btn.dataset.nav);
  });

  document.getElementById('modalClose').onclick = closeModal;
  modalBackdrop.onclick = (e) => {
    if (e.target === modalBackdrop) closeModal();
  };

  document.getElementById('btnSearch').onclick = () => {
    state.search = searchInput.value.trim();
    state.sort = sortSelect.value;
    renderCurrentView();
  };
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      state.search = searchInput.value.trim();
      state.sort = sortSelect.value;
      renderCurrentView();
    }
  });
  sortSelect.onchange = () => {
    state.sort = sortSelect.value;
    renderCurrentView();
  };

  btnQuickUpload.onclick = () => {
    state.studioTab = 'upload';
    setNav('studio');
  };

  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
  } catch {
    state.user = null;
  }

  renderTopbarAuth();
  renderCurrentView();
}

bootstrap();
